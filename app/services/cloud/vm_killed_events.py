"""A cloud VM Fleet lost without saving it: recorded once, told in plain words (`docs/service-identity.md` §12.6).

Its node agent was killed — out of memory, a crash, the server restarting —
or its VM's own process exited. The gateway reports each loss once per
event id; the portal shows it on the workspace and the producer reads its
own with `GET /v1/vm/events`. What survives is what Fleet says: a VM paused
with a current snapshot starts where it left off; any other boots clean,
its workspace files kept and its running processes gone.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.api.base_v1.schema.vm_events import VmKilledEventRecord, VmKilledReport
from app.db.sql.audit_events import AuditEventDB, AuditRecord
from app.db.sql.models.vm_killed_event import VmKilledEvent
from app.db.sql.organizations import OrganizationDB
from app.db.sql.vm_killed_events import VmKilledEventsDB
from app.security.platform_caller import PlatformCaller
from app.security.producer import ProducerRef
from app.services.cloud.vm_killed_event_errors import OrganisationUnknown

#: How these rows read in the trail: the platform's report, not a person's request.
ROUTE = 'producer-vm/killed'
#: How far back the portal and the producer are shown losses.
SHOWN_FOR = timedelta(days=30)

#: Why it stopped, by reason (and, out of memory, by whose process was taken).
_WHY = {
    ('oom', 'node_agent'): 'the server it runs on ran out of memory',
    ('oom', 'vm'): 'the server it runs on ran out of memory',
    ('oom', 'vm_limit'): 'it used all the memory it is allowed',
    ('oom', None): 'the server it runs on ran out of memory',
    ('agent_restart', None): 'the cloud service that runs it stopped unexpectedly',
    ('agent_stop', None): 'the cloud service that runs it was stopped before it could save it',
    ('node_restart', None): 'the server it runs on restarted',
    ('firecracker_exit', None): 'it stopped unexpectedly',
}
_NEXT = {
    'clean_boot': (
        'It starts again from a clean boot: files saved in the workspace were kept, running processes were not.'
    ),
    'snapshot': 'It starts again where it left off: nothing was lost.',
}


class VmKilledEvents:
    def __init__(
        self,
        *,
        db: VmKilledEventsDB | None = None,
        orgs: OrganizationDB | None = None,
        audit: AuditEventDB | None = None,
    ) -> None:
        self._db = db or VmKilledEventsDB()
        self._orgs = orgs or OrganizationDB()
        self._audit = audit or AuditEventDB()

    @staticmethod
    def summary(row: VmKilledEvent) -> str:
        """When and why the VM stopped, and what its next start keeps, in one or two sentences."""
        at = row.at.astimezone(timezone.utc)
        why = _WHY.get((row.reason, row.oom if row.reason == 'oom' else None), 'it stopped unexpectedly')
        return (
            f"This workspace's VM was stopped at {at:%H:%M} UTC on {at.day} {at:%b %Y} because {why}. "
            f'{_NEXT.get(row.next_start, _NEXT["clean_boot"])}'
        )

    @classmethod
    def as_record(cls, org_id: str, row: VmKilledEvent) -> VmKilledEventRecord:
        return VmKilledEventRecord(
            event_id=row.event_id,
            org_id=org_id,
            producer=ProducerRef.stored(row.producer_kind, row.producer_id),
            incarnation=row.incarnation,
            at=row.at,
            reason=row.reason,  # type: ignore[arg-type]
            oom=row.oom,  # type: ignore[arg-type]
            exit_code=row.exit_code,
            signal=row.signal,
            next_start=row.next_start,  # type: ignore[arg-type]
            processes_lost=row.processes_lost,
            summary=cls.summary(row),
            recorded_at=row.recorded_at,
        )

    async def record(
        self, org_id: str, producer: ProducerRef, body: VmKilledReport, *, by: PlatformCaller
    ) -> tuple[VmKilledEventRecord, bool]:
        """Keep the report once; the kept record, and whether it is new."""
        if await self._orgs.get_by_id(org_id) is None:
            raise OrganisationUnknown()
        row = VmKilledEvent(
            event_id=body.event_id,
            producer_kind=producer.kind,
            producer_id=producer.id,
            incarnation=body.incarnation,
            at=body.at if body.at.tzinfo else body.at.replace(tzinfo=timezone.utc),
            reason=body.reason,
            oom=body.oom if body.reason == 'oom' else None,
            exit_code=body.exit_code,
            signal=body.signal,
            next_start=body.next_start,
            processes_lost=body.processes_lost,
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
                        'oom': row.oom,
                        'next_start': body.next_start,
                        'node': body.node,
                        'by_client': by.client_id,
                    },
                )
            )
        kept = row if created else await self._db.get(org_id, body.event_id)
        return self.as_record(org_id, kept or row), created

    async def for_org(self, org_id: str, *, now: datetime) -> list[VmKilledEventRecord]:
        """The organisation's losses of the last `SHOWN_FOR`, newest first."""
        rows = await self._db.latest(org_id, since=now - SHOWN_FOR)
        return [self.as_record(org_id, row) for row in rows]

    async def for_producer(self, org_id: str, producer: ProducerRef, *, now: datetime) -> list[VmKilledEventRecord]:
        """One producer's losses of the last `SHOWN_FOR`, newest first."""
        rows = await self._db.latest(
            org_id, since=now - SHOWN_FOR, producer_kind=producer.kind, producer_id=producer.id, limit=50
        )
        return [self.as_record(org_id, row) for row in rows]
