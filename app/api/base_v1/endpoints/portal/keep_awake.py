"""The organisation's held-awake workspaces: read them, hold one, give it up
(`docs/service-identity.md` §12.1).

An operator sees which workspaces are held awake and until when, and may
set or clear a window. The organisation is in the path: an org admin in
theirs, the super admin in any. Every set and every clear is in the audit
trail with the workspace and the deadline.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.base_v1.schema.audit_detail import KeepAwakeAudit
from app.api.base_v1.schema.keep_awake import KeepAwakeList, KeepAwakeRequest, KeepAwakeWindow
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.producer import ProducerKind
from app.services.cloud.keep_awake import KeepAwake, KeepAwakeRefused

router = APIRouter()


@router.get('/orgs/{org_id}/keep-awake', response_model=KeepAwakeList)
async def read(org_id: str, authority: OrgAuthority = Depends(require_org_authority)) -> KeepAwakeList:
    """Every workspace of the organisation that is held awake, with its window."""
    keep_awake = KeepAwake()
    return KeepAwakeList(
        workspaces=await keep_awake.held(authority.org_id),
        max_keep_awake_s=await keep_awake.cap_of(authority.org_id),
    )


@router.put('/orgs/{org_id}/producers/{kind}/{producer_id}/keep-awake', response_model=KeepAwakeWindow)
async def hold(
    request: Request,
    kind: ProducerKind,
    producer_id: str,
    body: KeepAwakeRequest,
    authority: OrgAuthority = Depends(require_org_authority),
) -> KeepAwakeWindow:
    """Hold this workspace awake for the seconds asked for."""
    try:
        window = await KeepAwake().hold(authority.org_id, kind, producer_id, body.seconds)
    except KeepAwakeRefused as refused:
        raise HTTPException(status_code=refused.status, detail=refused.detail) from refused
    RequestAudit.of(request).set_target(target_type='producer', target_id=producer_id)
    RequestAudit.of(request).add_detail(
        KeepAwakeAudit(producer_kind=kind, producer_id=producer_id, until=window.keep_awake_until, held=True)
    )
    return window


@router.delete('/orgs/{org_id}/producers/{kind}/{producer_id}/keep-awake', status_code=status.HTTP_204_NO_CONTENT)
async def release(
    request: Request,
    kind: ProducerKind,
    producer_id: str,
    authority: OrgAuthority = Depends(require_org_authority),
) -> Response:
    """Give the window up: the workspace idles as it would without one."""
    await KeepAwake().release(authority.org_id, kind, producer_id)
    RequestAudit.of(request).set_target(target_type='producer', target_id=producer_id)
    RequestAudit.of(request).add_detail(KeepAwakeAudit(producer_kind=kind, producer_id=producer_id, held=False))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
