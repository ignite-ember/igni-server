"""Producers' VM credentials, in the organisation's own database."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import StrEnum

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.db.sql.bind_chunks import chunks
from app.db.sql.models.vm_credential import VmCredential
from app.db.sql.schemas.vm_credential import PendingPickup
from app.db.sql.tenancy import TenantData

#: How many rotated-away secrets are remembered for reuse detection.
REMEMBERED = 20


class Rotation(StrEnum):
    """What presenting a credential came to."""

    ROTATED = 'rotated'
    #: The one retry of the last rotation, its successor never presented:
    #: that successor invalidated, a new one issued.
    RETRIED = 'retried'
    #: An older generation of a working family: it has been revoked.
    REUSED = 'reused'
    #: Not this family's, or a generation too old to recognise.
    UNKNOWN = 'unknown'
    REVOKED = 'revoked'


class VmCredentialsDB(TenantData):
    async def issue(self, org_id: str, credential: VmCredential, *, by_id: str, replaced_reason: str) -> VmCredential:
        """Store a new family, revoking the producer's working one in the same transaction."""
        now = datetime.now(timezone.utc)
        for attempt in range(2):
            try:
                async with self.session_scope(org_id) as session:
                    await session.execute(
                        update(VmCredential)
                        .where(
                            VmCredential.producer_kind == credential.producer_kind,
                            VmCredential.producer_id == credential.producer_id,
                            VmCredential.revoked_at.is_(None),
                        )
                        .values(revoked_at=now, revoked_reason=replaced_reason, revoked_by_id=by_id)
                    )
                    session.add(credential)
                return credential
            except IntegrityError:
                # Two issues for one producer at once: the other won the
                # unique index; this one replaces it on the second try.
                if attempt:
                    raise
        return credential

    async def get(self, org_id: str, credential_id: str) -> VmCredential | None:
        async with self.session_scope(org_id) as session:
            return await session.get(VmCredential, credential_id)

    async def active(
        self, org_id: str, *, producer_kind: str | None = None, producer_id: str | None = None
    ) -> list[VmCredential]:
        query = select(VmCredential).where(VmCredential.revoked_at.is_(None))
        if producer_kind:
            query = query.where(VmCredential.producer_kind == producer_kind)
        if producer_id:
            query = query.where(VmCredential.producer_id == producer_id)
        async with self.session_scope(org_id) as session:
            rows = await session.execute(query.order_by(VmCredential.created_at))
            return list(rows.scalars().all())

    async def latest(self, org_id: str, producer_kind: str, producer_id: str) -> VmCredential | None:
        """The producer's most recently issued family, working or not."""
        query = (
            select(VmCredential)
            .where(VmCredential.producer_kind == producer_kind, VmCredential.producer_id == producer_id)
            .order_by(VmCredential.created_at.desc())
            .limit(1)
        )
        async with self.session_scope(org_id) as session:
            return (await session.execute(query)).scalar_one_or_none()

    async def last_used(self, org_id: str, producer_kind: str, producer_ids: list[str]) -> dict[str, datetime]:
        """When each of these producers' VMs last signed in or was used; one that never did is left out.

        Over every family, revoked ones too: signing in makes one, and
        what moves the idle clock marks it.
        """
        found: dict[str, datetime] = {}
        async with self.session_scope(org_id) as session:
            for part in chunks(producer_ids):
                rows = await session.execute(
                    select(
                        VmCredential.producer_id,
                        func.max(func.coalesce(VmCredential.last_used_at, VmCredential.created_at)),
                    )
                    .where(VmCredential.producer_kind == producer_kind, VmCredential.producer_id.in_(part))
                    .group_by(VmCredential.producer_id)
                )
                found.update({str(producer_id): at for producer_id, at in rows.all()})
        return found

    async def rotate(
        self,
        org_id: str,
        credential_id: str,
        *,
        generation: int,
        presented_hash: str,
        successor_hash: str,
        retry_hash: str,
        counts_as_use: bool = True,
    ) -> Rotation:
        """Swap the presented secret for its successor — once — or take one retry of the last swap.

        The current secret becomes `successor_hash`. The one before it, presented
        while the current has never been, is a VM whose write of the reply was
        lost: the current is invalidated and `retry_hash` becomes the secret,
        once. Anything else rotated-away revokes the family. The row lock makes
        two exchanges of one secret at once take turns. Only an exchange that
        `counts_as_use` moves the idle clock (`last_used_at`).
        """
        now = datetime.now(timezone.utc)
        async with self.session_scope(org_id) as session:
            row = (
                await session.execute(select(VmCredential).where(VmCredential.id == credential_id).with_for_update())
            ).scalar_one_or_none()
            if row is None:
                return Rotation.UNKNOWN
            if row.revoked_at is not None:
                return Rotation.REVOKED
            just_before = row.previous_hashes[0] if row.previous_hashes else None
            if generation == row.generation and presented_hash == row.secret_hash:
                outcome, new_hash = Rotation.ROTATED, successor_hash
            elif just_before is not None and [generation, presented_hash] == list(just_before) and not row.retry_used:
                # The current generation can never have been presented: an
                # exchange of it would have rotated it away.
                outcome, new_hash = Rotation.RETRIED, retry_hash
            elif [generation, presented_hash] in [list(pair) for pair in row.previous_hashes]:
                row.revoked_at = now
                row.revoked_reason = 'reused'
                return Rotation.REUSED
            else:
                return Rotation.UNKNOWN
            row.previous_hashes = [[row.generation, row.secret_hash], *row.previous_hashes][:REMEMBERED]
            row.generation += 1
            row.secret_hash = new_hash
            if counts_as_use:
                row.last_used_at = now
            row.rotated_at = now
            row.retry_used = outcome == Rotation.RETRIED
            return outcome

    async def revoke(self, org_id: str, credential_id: str, *, reason: str, by_id: str | None) -> bool:
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                update(VmCredential)
                .where(VmCredential.id == credential_id, VmCredential.revoked_at.is_(None))
                .values(revoked_at=datetime.now(timezone.utc), revoked_reason=reason, revoked_by_id=by_id)
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]

    async def revoke_producer(self, org_id: str, producer_kind: str, producer_id: str, *, reason: str) -> int:
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                update(VmCredential)
                .where(
                    VmCredential.producer_kind == producer_kind,
                    VmCredential.producer_id == producer_id,
                    VmCredential.revoked_at.is_(None),
                )
                .values(revoked_at=datetime.now(timezone.utc), revoked_reason=reason)
            )
            return int(result.rowcount or 0)  # type: ignore[attr-defined]

    async def revoke_producers(self, org_id: str, producer_kind: str, producer_ids: list[str], *, reason: str) -> int:
        """Revoke the working credentials of many producers of one kind at once."""
        revoked = 0
        async with self.session_scope(org_id) as session:
            for part in chunks(producer_ids):
                result = await session.execute(
                    update(VmCredential)
                    .where(
                        VmCredential.producer_kind == producer_kind,
                        VmCredential.producer_id.in_(part),
                        VmCredential.revoked_at.is_(None),
                    )
                    .values(revoked_at=datetime.now(timezone.utc), revoked_reason=reason)
                )
                revoked += int(result.rowcount or 0)  # type: ignore[attr-defined]
        return revoked

    async def waiting(self, org_id: str, producer_kind: str, producer_id: str) -> PendingPickup | None:
        """An app's or a space's credential waiting for pickup, still encrypted."""
        async with self.session_scope(org_id) as session:
            row = (
                await session.execute(
                    select(VmCredential).where(
                        VmCredential.producer_kind == producer_kind,
                        VmCredential.producer_id == producer_id,
                        VmCredential.revoked_at.is_(None),
                        VmCredential.pending_pickup.is_not(None),
                    )
                )
            ).scalar_one_or_none()
            if row is None or row.pending_pickup is None:
                return None
            return PendingPickup(family_id=row.id, sealed=row.pending_pickup)

    async def pick_up(self, org_id: str, waiting: PendingPickup, *, by_client_id: str) -> bool:
        """Mark a waiting credential picked up, once; False if another pickup, a revocation or a move came first."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                update(VmCredential)
                .where(
                    VmCredential.id == waiting.family_id,
                    VmCredential.revoked_at.is_(None),
                    VmCredential.pending_pickup == waiting.sealed,
                )
                .values(pending_pickup=None, picked_up_at=datetime.now(timezone.utc), picked_up_by=by_client_id)
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]
