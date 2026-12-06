"""A producer's own cloud VM, lost without being saved (`docs/service-identity.md` §12.6).

A person's session or an app's token (`require_producer`): its own VM's
losses of the last 30 days, newest first, each with the sentence the portal
shows.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from app.api.base_v1.schema.vm_events import VmKilledEventList
from app.security.producer import ProducerCaller, ProducerRef, require_producer
from app.services.cloud.vm_killed_events import VmKilledEvents

router = APIRouter(prefix='/vm')


@router.get('/events', response_model=VmKilledEventList)
async def my_vm_events(caller: ProducerCaller = Depends(require_producer)) -> VmKilledEventList:
    """When the caller's own VM was stopped without being saved, why, and what its next start keeps."""
    events = await VmKilledEvents().for_producer(
        caller.org_id or '', ProducerRef(kind=caller.kind, id=caller.id), now=datetime.now(timezone.utc)
    )
    return VmKilledEventList(events=events)
