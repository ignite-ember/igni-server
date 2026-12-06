"""A cloud VM Fleet lost without saving it (`docs/service-identity.md` §12.6).

A platform token — the gateway's. Each event id is kept once: 201 when it
is new, 200 with the kept record for a repeat; 404 for an organisation
that does not exist.
"""

from fastapi import APIRouter, Depends, Response, status

from app.api.base_v1.schema.vm_events import VmKilledEventRecord, VmKilledReport
from app.security.platform_caller import PlatformCaller, require_platform
from app.security.producer import ProducerKind, ProducerRef
from app.services.cloud.vm_killed_event_refusals import VmKilledEventRefusals
from app.services.cloud.vm_killed_events import VmKilledEvents

router = APIRouter()


@router.post(
    '/orgs/{org_id}/producers/{kind}/{producer_id}/vm-events',
    response_model=VmKilledEventRecord,
    status_code=status.HTTP_201_CREATED,
)
async def report(
    org_id: str,
    kind: ProducerKind,
    producer_id: str,
    body: VmKilledReport,
    response: Response,
    platform: PlatformCaller = Depends(require_platform),
) -> VmKilledEventRecord:
    with VmKilledEventRefusals():
        record, created = await VmKilledEvents().record(
            org_id, ProducerRef(kind=kind, id=producer_id), body, by=platform
        )
    if not created:
        response.status_code = status.HTTP_200_OK
    return record
