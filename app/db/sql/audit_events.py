"""Writing and reading the audit trail.

There is deliberately no `update` here, and there never should be — but
the guarantee lives in the database (`audit_events_no_update`), not in
this file's omissions. See the migration for why that distinction matters.

Two trails. An action inside an organisation goes to that organisation's
own database, with the rest of its data; an action with no organisation —
a sign-in, a super admin's change to the deployment — goes to the shared
plane. `org_id` on the record decides which, and reading takes the same
argument: an organisation, or `None` for the deployment's own trail.
"""

from __future__ import annotations

from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import logging
from typing import Any
import uuid

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.audit_chain import AuditChain, GENESIS
from app.db.sql.models.audit_event import (
    AuditCheckpoint,
    AuditCheckpointColumns,
    AuditColumns,
    AuditEvent,
    DeploymentAuditCheckpoint,
    DeploymentAuditEvent,
)
from app.db.sql.tenancy import TenantData, TenantSessions
from app.db.sql.tenant_registry import TenantRegistryDB
from app.monitoring import AUDIT_EVENTS_WRITTEN, AUDIT_WRITE_FAILURES

logger = logging.getLogger(__name__)

# Anything at or above this is a refusal rather than a failure. 4xx that
# is not 401/403 is a bad request, which is noise; the two that matter are
# the ones that say "you were not allowed".
_DENIED_STATUSES = frozenset({401, 403})

#: The advisory lock that serialises writers of one trail (one per database).
CHAIN_LOCK = 'igni/audit-chain'


def classify(status_code: int) -> str:
    """Coarse outcome, so a reviewer can filter without knowing HTTP.

    `denied` is separated from `error` because a run of refusals against
    one actor is the pattern worth alerting on, and it is invisible if
    everything non-2xx is lumped together.
    """
    if status_code in _DENIED_STATUSES:
        return 'denied'
    if 200 <= status_code < 400:
        return 'success'
    return 'error'


@dataclass(frozen=True)
class AuditRecord:
    """What happened, as the middleware or a handler saw it."""

    method: str
    route: str
    status_code: int
    actor_user_id: str | None = None
    actor_email: str | None = None
    org_id: str | None = None
    target_type: str | None = None
    target_id: str | None = None
    client_host: str | None = None
    forwarded_for: str | None = None
    user_agent: str | None = None
    detail: dict[str, Any] | None = None


class AuditEventDB(TenantData):
    """The audit trail: each organisation's, and the deployment's."""

    def __init__(
        self,
        *,
        sessions: TenantSessions | None = None,
        tenants: TenantRegistryDB | None = None,
    ) -> None:
        super().__init__(sessions=sessions)
        self._tenants = tenants or TenantRegistryDB()

    def _trail(self, org_id: str | None) -> AbstractAsyncContextManager[AsyncSession]:
        """The session for one trail: an organisation's database, or the shared plane."""
        return self.session_scope(org_id) if org_id is not None else SQLAlchemySessionManager().session_scope()

    @staticmethod
    def _table(org_id: str | None) -> type[AuditEvent] | type[DeploymentAuditEvent]:
        return AuditEvent if org_id is not None else DeploymentAuditEvent

    @staticmethod
    def _checkpoints(org_id: str | None) -> type[AuditCheckpoint] | type[DeploymentAuditCheckpoint]:
        return AuditCheckpoint if org_id is not None else DeploymentAuditCheckpoint

    async def _head(self, session: AsyncSession, org_id: str | None) -> tuple[int, str]:
        """The last event's `seq` and hash; after a cut that removed all, the checkpoint's; else 0 and `GENESIS`."""
        table = self._table(org_id)
        last = (await session.execute(select(table.seq, table.hash).order_by(table.seq.desc()).limit(1))).first()
        if last is not None:
            return int(last.seq), str(last.hash)
        cut = await self._last_cut(session, org_id)
        return (int(cut.seq), str(cut.hash)) if cut is not None else (0, GENESIS)

    async def _last_cut(self, session: AsyncSession, org_id: str | None) -> AuditCheckpointColumns | None:
        checkpoints = self._checkpoints(org_id)
        return (await session.execute(select(checkpoints).order_by(checkpoints.seq.desc()).limit(1))).scalars().first()

    async def record(self, event: AuditRecord) -> None:
        """Append one event.

        **Never raises.** A failure to write the audit row is logged at
        ERROR and swallowed, which is a real trade-off and worth stating:
        the alternative is refusing the request, which turns a database
        hiccup into an outage on every privileged endpoint at once.

        The argument for failing open is that this table lives in the same
        database the request itself just used — so a write failure here
        almost always means the request failed too, and the interesting
        case (a successful mutation with no record of it) is rare. The
        argument against is that it is exactly the case an attacker would
        want. The compromise is that it is loud: `AUDIT WRITE FAILED`
        appears in the log with the event that was lost, so a deployment
        shipping logs to an aggregator can alert on it.
        """
        try:
            async with self._trail(event.org_id) as session:
                # One writer at a time per trail, so each event links to the one before it.
                await session.execute(text('SELECT pg_advisory_xact_lock(hashtext(:k))'), {'k': CHAIN_LOCK})
                seq, prev_hash = await self._head(session, event.org_id)
                row = self._table(event.org_id)(
                    id=str(uuid.uuid4()),
                    occurred_at=datetime.now(timezone.utc),
                    actor_user_id=event.actor_user_id,
                    actor_email=event.actor_email,
                    org_id=event.org_id,
                    method=event.method,
                    route=event.route,
                    target_type=event.target_type,
                    target_id=event.target_id,
                    status_code=event.status_code,
                    outcome=classify(event.status_code),
                    client_host=event.client_host,
                    forwarded_for=event.forwarded_for,
                    user_agent=event.user_agent,
                    detail=AuditChain.detail(event.detail),
                    seq=seq + 1,
                    prev_hash=prev_hash,
                )
                row.hash = AuditChain.digest(row, prev_hash)
                session.add(row)
            AUDIT_EVENTS_WRITTEN.inc()
        except Exception:
            # Counted as well as logged. "Alertable in principle" was the
            # whole of LG-6's evidence for a year — a log line nobody had
            # written a rule for. `igni_audit_write_failures_total` is
            # that rule's left-hand side.
            AUDIT_WRITE_FAILURES.inc()
            # The event itself goes in the message: a lost audit row that
            # leaves no trace at all is the worst of both worlds.
            logger.exception(
                'AUDIT WRITE FAILED — %s %s by %s (%s) → %s',
                event.method,
                event.route,
                event.actor_user_id or 'anonymous',
                event.actor_email or '-',
                event.status_code,
            )

    async def list_events(
        self,
        *,
        org_id: str | None,
        actor_user_id: str | None = None,
        target_id: str | None = None,
        outcome: str | None = None,
        limit: int = 100,
        before: datetime | None = None,
        since: datetime | None = None,
        oldest_first: bool = False,
    ) -> list[AuditColumns]:
        """Keyset-paginated on `occurred_at`. Newest first by default.

        One trail: the organisation's, or with `None` the deployment's.
        Required rather than defaulted, so no caller reads the
        deployment's trail by forgetting to name an organisation.

        Keyset rather than `OFFSET`: an audit table is append-heavy and
        read rarely, so an offset scan gets slower exactly as the table
        becomes worth reading. `before` is the `occurred_at` of the last
        row a caller saw.

        `oldest_first` with `since` is the other direction, for a
        collector resuming an export rather than a person reviewing. The
        order has to match the cursor: ascending rows with a descending
        cursor is an importer that re-reads the newest page forever.
        """
        table = self._table(org_id)
        if oldest_first:
            query = select(table).order_by(table.occurred_at.asc(), table.id.asc())
        else:
            query = select(table).order_by(table.occurred_at.desc(), table.id.desc())

        if actor_user_id is not None:
            query = query.where(table.actor_user_id == actor_user_id)
        if target_id is not None:
            query = query.where(table.target_id == target_id)
        if outcome is not None:
            query = query.where(table.outcome == outcome)
        if before is not None:
            query = query.where(table.occurred_at < before)
        if since is not None:
            # Inclusive, so a collector that stores the last timestamp it
            # ingested re-reads one row rather than skipping one. A
            # duplicate is harmless — the id is stable and every sane
            # importer deduplicates — while a gap in an audit trail is
            # the thing this table exists to not have.
            query = query.where(table.occurred_at >= since)

        # 1000 for a page, more for an export: a SIEM backfill of a year
        # in 1000-row batches is 300 round trips nobody will script
        # correctly.
        query = query.limit(max(1, min(limit, 50_000 if oldest_first else 1000)))

        async with self._trail(org_id) as session:
            return list((await session.execute(query)).scalars().all())

    async def chain_page(self, *, org_id: str | None, after_seq: int, limit: int) -> list[AuditColumns]:
        """Events after `after_seq` in chain order, for verification."""
        table = self._table(org_id)
        query = select(table).where(table.seq > after_seq).order_by(table.seq.asc()).limit(limit)
        async with self._trail(org_id) as session:
            return list((await session.execute(query)).scalars().all())

    async def last_cut(self, *, org_id: str | None) -> AuditCheckpointColumns | None:
        """The latest checkpoint retention left in this trail; None when nothing was ever removed."""
        async with self._trail(org_id) as session:
            return await self._last_cut(session, org_id)

    async def prune(self, *, older_than_days: int) -> int:
        """Delete events older than the retention window; returns the count.

        `older_than_days <= 0` is a no-op meaning "keep everything", which
        is the default. Retention is a policy decision an operator makes,
        and a default that silently discarded audit history would be the
        wrong way round — GDPR Article 5(1)(e) asks for a limit, not for
        deletion by surprise.

        Only a prefix of the chain goes: everything up to the newest event
        older than the window, with that event's hash kept as a checkpoint
        so the events that remain still verify.
        """
        if older_than_days <= 0:
            return 0

        cutoff = datetime.now(timezone.utc) - timedelta(days=older_than_days)
        removed = 0
        trails: list[str | None] = [None, *await self._tenants.active_org_ids()]
        for org_id in trails:
            removed += await self._cut(org_id, cutoff)

        if removed:
            logger.info(
                'Audit retention: removed %d event(s) older than %d day(s)',
                removed,
                older_than_days,
            )
        return removed

    async def _cut(self, org_id: str | None, cutoff: datetime) -> int:
        """Remove one trail's events up to the newest older than `cutoff`, leaving a checkpoint."""
        table = self._table(org_id)
        async with self._trail(org_id) as session:
            await session.execute(text('SELECT pg_advisory_xact_lock(hashtext(:k))'), {'k': CHAIN_LOCK})
            last = (
                await session.execute(
                    select(table.seq, table.hash).where(table.occurred_at < cutoff).order_by(table.seq.desc()).limit(1)
                )
            ).first()
            if last is None:
                return 0
            count = int(await session.scalar(select(func.count()).select_from(table).where(table.seq <= last.seq)) or 0)
            await session.execute(delete(table).where(table.seq <= last.seq))
            session.add(self._checkpoints(org_id)(seq=int(last.seq), hash=str(last.hash), removed=count))
            return count
