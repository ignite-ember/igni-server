"""`/v1/apps/{app_id}/keep-awake`: an app holds its workspace awake for a window.

The app's own token only, and only for itself or for one of its spaces
(`docs/service-identity.md` §12.3). A window holds the workspace's VM up:
the node agent does not pause or suspend it before the deadline. Asking
again extends the window; giving it up lets the VM idle again.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.base_v1.schema.audit_detail import KeepAwakeAudit
from app.api.base_v1.schema.keep_awake import KeepAwakeRequest, KeepAwakeWindow
from app.db.sql.models.app_space import SPACE
from app.db.sql.models.registered_client import APP
from app.db.sql.spaces import SpacesDB
from app.middlewares.request_audit import RequestAudit
from app.security.producer import ProducerCaller, require_producer
from app.services.cloud.keep_awake import KeepAwake, KeepAwakeRefused

router = APIRouter(prefix='/apps/{app_id}')


def _own(caller: ProducerCaller, app_id: str) -> str:
    """The app's organisation, when the caller is that app."""
    if caller.kind != APP or caller.id != app_id or not caller.org_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='Not your app')
    return caller.org_id


async def _space_id(org_id: str, app_id: str, external_id: str) -> str:
    """The space's own id (the feed's producer id), from the external id the app knows it by."""
    space = await SpacesDB().by_external(org_id, app_id, external_id)
    if space is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such space')
    return space.id


@router.put('/keep-awake', response_model=KeepAwakeWindow)
async def hold(
    request: Request,
    app_id: str,
    body: KeepAwakeRequest,
    caller: ProducerCaller = Depends(require_producer),
) -> KeepAwakeWindow:
    """Hold this app's own VM awake for the seconds asked for."""
    org_id = _own(caller, app_id)
    try:
        window = await KeepAwake().hold(org_id, APP, app_id, body.seconds)
    except KeepAwakeRefused as refused:
        raise HTTPException(status_code=refused.status, detail=refused.detail) from refused
    RequestAudit.of(request).set_target(target_type='producer', target_id=app_id)
    RequestAudit.of(request).add_detail(
        KeepAwakeAudit(producer_kind=APP, producer_id=app_id, until=window.keep_awake_until, held=True)
    )
    return window


@router.get('/keep-awake', response_model=KeepAwakeWindow)
async def read(app_id: str, caller: ProducerCaller = Depends(require_producer)) -> KeepAwakeWindow:
    """The window this app's own VM holds now."""
    org_id = _own(caller, app_id)
    window = await KeepAwake().window(org_id, APP, app_id)
    if window is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No window')
    return window


@router.delete('/keep-awake', status_code=status.HTTP_204_NO_CONTENT)
async def release(
    request: Request,
    app_id: str,
    caller: ProducerCaller = Depends(require_producer),
) -> Response:
    """Give the window up: the VM idles as it would without one."""
    org_id = _own(caller, app_id)
    await KeepAwake().release(org_id, APP, app_id)
    RequestAudit.of(request).set_target(target_type='producer', target_id=app_id)
    RequestAudit.of(request).add_detail(KeepAwakeAudit(producer_kind=APP, producer_id=app_id, held=False))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put('/spaces/{external_id}/keep-awake', response_model=KeepAwakeWindow)
async def hold_space(
    request: Request,
    app_id: str,
    external_id: str,
    body: KeepAwakeRequest,
    caller: ProducerCaller = Depends(require_producer),
) -> KeepAwakeWindow:
    """Hold the VM of one of the app's spaces awake for the seconds asked for."""
    org_id = _own(caller, app_id)
    space_id = await _space_id(org_id, app_id, external_id)
    try:
        window = await KeepAwake().hold(org_id, SPACE, space_id, body.seconds)
    except KeepAwakeRefused as refused:
        raise HTTPException(status_code=refused.status, detail=refused.detail) from refused
    RequestAudit.of(request).set_target(target_type='producer', target_id=space_id)
    RequestAudit.of(request).add_detail(
        KeepAwakeAudit(producer_kind=SPACE, producer_id=space_id, until=window.keep_awake_until, held=True)
    )
    return window


@router.get('/spaces/{external_id}/keep-awake', response_model=KeepAwakeWindow)
async def read_space(
    app_id: str, external_id: str, caller: ProducerCaller = Depends(require_producer)
) -> KeepAwakeWindow:
    """The window one of the app's spaces holds now."""
    org_id = _own(caller, app_id)
    space_id = await _space_id(org_id, app_id, external_id)
    window = await KeepAwake().window(org_id, SPACE, space_id)
    if window is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No window')
    return window


@router.delete('/spaces/{external_id}/keep-awake', status_code=status.HTTP_204_NO_CONTENT)
async def release_space(
    request: Request,
    app_id: str,
    external_id: str,
    caller: ProducerCaller = Depends(require_producer),
) -> Response:
    """Give one of the app's spaces' window up: its VM idles as it would without one."""
    org_id = _own(caller, app_id)
    space_id = await _space_id(org_id, app_id, external_id)
    await KeepAwake().release(org_id, SPACE, space_id)
    RequestAudit.of(request).set_target(target_type='producer', target_id=space_id)
    RequestAudit.of(request).add_detail(KeepAwakeAudit(producer_kind=SPACE, producer_id=space_id, held=False))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
