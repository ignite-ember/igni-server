"""A producer's own cloud VM, lost without being saved, and its scheduled wakes held back
(`docs/service-identity.md` §12.6 and §12.7).

A person's session or an app's token (`require_producer`): its own VM's of
the last 30 days, newest first, each with the sentence the portal shows.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from app.api.base_v1.schema.vm_events import VmEventList
from app.security.producer import ProducerCaller, ProducerRef, require_producer
from app.services.cloud.vm_killed_events import VmKilledEvents
from app.services.cloud.vm_refused_wakes import VmRefusedWakes

router = APIRouter(prefix='/vm')


@router.get('/events', response_model=VmEventList)
async def my_vm_events(caller: ProducerCaller = Depends(require_producer)) -> VmEventList:
    """When the caller's own VM was stopped without being saved, why, and what its next start keeps.

    Its scheduled wakes held back by the awake-time allowance are told apart, as `refused_wakes`.
    """
    org_id, me, now = caller.org_id or '', ProducerRef(kind=caller.kind, id=caller.id), datetime.now(timezone.utc)
    return VmEventList(
        events=await VmKilledEvents().for_producer(org_id, me, now=now),
        refused_wakes=await VmRefusedWakes().for_producer(org_id, me, now=now),
    )
