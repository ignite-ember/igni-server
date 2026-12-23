"""A scheduled wake held back by the awake-time allowance: kept once, told in plain words
(`docs/service-identity.md` §12.7).

A sleeping VM wakes itself for its scheduled tasks. Fleet does not make that
wake while the organisation has no awake time left; the wake time stays, and
Fleet makes it once there is time again. Nothing was stopped and nothing
failed, so this is never one of the VMs lost (`vm_killed_events.py`).
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.api.base_v1.schema.vm_events import VmRefusedWakeRecord, VmWakeRefusedReport
from app.db.sql.audit_events import AuditEventDB, AuditRecord
from app.db.sql.models.vm_refused_wake import VmRefusedWake
from app.db.sql.organizations import OrganizationDB
from app.db.sql.vm_refused_wakes import VmRefusedWakesDB
from app.security.platform_caller import PlatformCaller
from app.security.producer import ProducerRef
from app.services.cloud.vm_killed_event_errors import OrganisationUnknown
from app.services.cloud.vm_killed_events import SHOWN_FOR

#: How these rows read in the trail: the platform's report, not a person's request.
ROUTE = 'producer-vm/wake-refused'


class VmRefusedWakes:
    def __init__(
        self,
        *,
        db: VmRefusedWakesDB | None = None,
        orgs: OrganizationDB | None = None,
        audit: AuditEventDB | None = None,
    ) -> None:
        self._db = db or VmRefusedWakesDB()
        self._orgs = orgs or OrganizationDB()
        self._audit = audit or AuditEventDB()

    @staticmethod
    def summary(row: VmRefusedWake) -> str:
        """Which scheduled start was held back, why, and when it is made after all."""
        at = row.at.astimezone(timezone.utc)
        return (
            f'A scheduled start due at {at:%H:%M} UTC on {at.day} {at:%b %Y} was held back because the organisation '
            "had used its month's awake time. The workspace starts for it once there is awake time again: at the "
            'start of the next month, or when the allowance is raised.'
        )

    @classmethod
    def as_record(cls, org_id: str, row: VmRefusedWake) -> VmRefusedWakeRecord:
        return VmRefusedWakeRecord(
            event_id=row.event_id,
            org_id=org_id,
            producer=ProducerRef.stored(row.producer_kind, row.producer_id),
            at=row.at,
            reason=row.reason,  # type: ignore[arg-type]
            summary=cls.summary(row),
            recorded_at=row.recorded_at,
        )

    async def record(
        self, org_id: str, producer: ProducerRef, body: VmWakeRefusedReport, *, by: PlatformCaller
    ) -> tuple[VmRefusedWakeRecord, bool]:
        """Keep the wake once; the kept record, and whether it is new."""
        if await self._orgs.get_by_id(org_id) is None:
            raise OrganisationUnknown()
        row = VmRefusedWake(
            producer_kind=producer.kind,
            producer_id=producer.id,
            at=body.at if body.at.tzinfo else body.at.replace(tzinfo=timezone.utc),
            event_id=body.event_id,
            reason=body.reason,
            node=body.node,
            message=body.message,
            recorded_at=datetime.now(timezone.utc),
        )
        created = await self._db.add(org_id, row)
        if created:
            await self._audit.record(
                AuditRecord(
                    method='SYSTEM',
                    route=ROUTE,
                    status_code=201,
                    org_id=org_id,
                    target_type=f'{producer.kind}_vm',
                    target_id=producer.id,
                    detail={
                        'event_id': body.event_id,
                        'reason': body.reason,
                        'at': row.at.isoformat(),
                        'node': body.node,
                        'by_client': by.client_id,
                    },
                )
            )
        kept = row if created else await self._db.get(org_id, producer.kind, producer.id, row.at)
        return self.as_record(org_id, kept or row), created

    async def for_org(self, org_id: str, *, now: datetime) -> list[VmRefusedWakeRecord]:
        """The organisation's held-back wakes of the last `SHOWN_FOR`, newest first."""
        rows = await self._db.latest(org_id, since=now - SHOWN_FOR)
        return [self.as_record(org_id, row) for row in rows]

    async def for_producer(self, org_id: str, producer: ProducerRef, *, now: datetime) -> list[VmRefusedWakeRecord]:
        """One producer's held-back wakes of the last `SHOWN_FOR`, newest first."""
        rows = await self._db.latest(
            org_id, since=now - SHOWN_FOR, producer_kind=producer.kind, producer_id=producer.id, limit=50
        )
        return [self.as_record(org_id, row) for row in rows]
