"""A queued live connection that gave up after its organisation's longest wait (`docs/service-identity.md` §11.5).

A platform token — the gateway's. 202, and one system audit record per
event id; 404 for an organisation that does not exist.
"""

from fastapi import APIRouter, Depends, status

from app.api.base_v1.schema.queue_timeouts import QueueTimeoutAck, QueueTimeoutReport
from app.security.platform_caller import PlatformCaller, require_platform
from app.security.producer import ProducerKind, ProducerRef
from app.services.cloud.capacity_limit_refusals import CapacityLimitRefusals
from app.services.cloud.queue_timeouts import QueueTimeouts

router = APIRouter()


@router.post(
    '/orgs/{org_id}/producers/{kind}/{producer_id}/queue-timeouts',
    response_model=QueueTimeoutAck,
    status_code=status.HTTP_202_ACCEPTED,
)
async def report(
    org_id: str,
    kind: ProducerKind,
    producer_id: str,
    body: QueueTimeoutReport,
    _platform: PlatformCaller = Depends(require_platform),
) -> QueueTimeoutAck:
    with CapacityLimitRefusals():
        return await QueueTimeouts().record(org_id, ProducerRef(kind=kind, id=producer_id), body)
