"""What Fleet reports of a cloud VM: lost without being saved, or a scheduled wake not made
(`docs/service-identity.md` §12.6 and §12.7).

A platform token — the gateway's. Each loss is kept once per event id and
each held-back wake once per wake time: 201 when it is new, 200 with the
kept record for a repeat; 404 for an organisation that does not exist.
"""

from fastapi import APIRouter, Depends, Response, status

from app.api.base_v1.schema.vm_events import (
    VmKilledEventRecord,
    VmKilledReport,
    VmRefusedWakeRecord,
    VmWakeRefusedReport,
)
from app.security.platform_caller import PlatformCaller, require_platform
from app.security.producer import ProducerKind, ProducerRef
from app.services.cloud.vm_killed_event_refusals import VmKilledEventRefusals
from app.services.cloud.vm_killed_events import VmKilledEvents
from app.services.cloud.vm_refused_wakes import VmRefusedWakes

router = APIRouter()


@router.post(
    '/orgs/{org_id}/producers/{kind}/{producer_id}/vm-events',
    response_model=VmKilledEventRecord | VmRefusedWakeRecord,
    status_code=status.HTTP_201_CREATED,
)
async def report(
    org_id: str,
    kind: ProducerKind,
    producer_id: str,
    body: VmKilledReport | VmWakeRefusedReport,
    response: Response,
    platform: PlatformCaller = Depends(require_platform),
) -> VmKilledEventRecord | VmRefusedWakeRecord:
    producer = ProducerRef(kind=kind, id=producer_id)
    record: VmKilledEventRecord | VmRefusedWakeRecord
    with VmKilledEventRefusals():
        if isinstance(body, VmWakeRefusedReport):
            record, created = await VmRefusedWakes().record(org_id, producer, body, by=platform)
        else:
            record, created = await VmKilledEvents().record(org_id, producer, body, by=platform)
    if not created:
        response.status_code = status.HTTP_200_OK
    return record
