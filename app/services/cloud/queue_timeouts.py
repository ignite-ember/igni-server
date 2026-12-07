"""A queued live connection gave up after its organisation's longest wait: one system audit record per report.

The wait itself is never audited; only its end, reported by the gateway
(`docs/service-identity.md` §11.5). A retried report is recorded once.
"""

from __future__ import annotations

from app.api.base_v1.schema.queue_timeouts import QueueTimeoutAck, QueueTimeoutAudit, QueueTimeoutReport
from app.db.redis.queue_timeout_reports import QueueTimeoutReportsSeen
from app.db.sql.audit_events import AuditEventDB, AuditRecord
from app.db.sql.organizations import OrganizationDB
from app.security.producer import ProducerRef
from app.services.cloud.capacity_limit_errors import CapacityOrganisationMissing

#: How these rows read in the trail: the platform's report, not a person's request.
ROUTE = 'producer-vm/queue-timeout'


class QueueTimeouts:
    def __init__(
        self,
        *,
        orgs: OrganizationDB | None = None,
        audit: AuditEventDB | None = None,
        seen: QueueTimeoutReportsSeen | None = None,
    ) -> None:
        self._orgs = orgs or OrganizationDB()
        self._audit = audit or AuditEventDB()
        self._seen = seen or QueueTimeoutReportsSeen()

    async def record(self, org_id: str, producer: ProducerRef, report: QueueTimeoutReport) -> QueueTimeoutAck:
        if await self._orgs.get_by_id(org_id) is None:
            raise CapacityOrganisationMissing()
        first = await self._seen.first(report.event_id)
        if first:
            detail = QueueTimeoutAudit(
                event_id=report.event_id,
                reason=report.reason,
                wake_class=report.wake_class,
                waited_s=report.waited_s,
                position=report.position,
            )
            try:
                await self._audit.record(self._row(org_id, producer, detail))
            except Exception:
                await self._seen.forget(report.event_id)
                raise
        return QueueTimeoutAck(event_id=report.event_id, recorded=first)

    @staticmethod
    def _row(org_id: str, producer: ProducerRef, detail: QueueTimeoutAudit) -> AuditRecord:
        return AuditRecord(
            method='SYSTEM',
            route=ROUTE,
            status_code=202,
            org_id=org_id,
            target_type=f'{producer.kind}_vm',
            target_id=producer.id,
            detail=detail.model_dump(mode='json', by_alias=True),
        )
