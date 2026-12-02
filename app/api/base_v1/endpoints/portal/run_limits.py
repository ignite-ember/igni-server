"""The limits on an agent's turn: the server's defaults, and an organisation's own."""

from fastapi import APIRouter, Depends, Request

from app.api.base_v1.schema.portal.user import PortalAccount
from app.api.base_v1.schema.run_limits import RunCapsResponse, RunLimitsBody, RunQuotaResponse
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.portal_auth import get_current_account
from app.security.super_admin import require_super_admin
from app.services.cloud.run_limits import RunLimits

router = APIRouter()


@router.get('/run-caps', response_model=RunCapsResponse)
async def get_caps(_account: PortalAccount = Depends(get_current_account)) -> RunCapsResponse:
    return await RunLimits().caps()


@router.put('/run-caps', response_model=RunCapsResponse)
async def set_caps(
    request: Request, body: RunLimitsBody, admin: PortalAccount = Depends(require_super_admin)
) -> RunCapsResponse:
    RequestAudit.of(request).set_target(target_type='platform_run_caps', target_id='1')
    RequestAudit.of(request).add_detail(body)
    return await RunLimits().set_caps(body, by_user_id=admin.user_id)


@router.get('/orgs/{org_id}/run-quota', response_model=RunQuotaResponse)
async def get_quota(authority: OrgAuthority = Depends(require_org_authority)) -> RunQuotaResponse:
    return await RunLimits().quota(authority.org_id)


@router.put('/orgs/{org_id}/run-quota', response_model=RunQuotaResponse)
async def set_quota(
    request: Request, body: RunLimitsBody, authority: OrgAuthority = Depends(require_org_authority)
) -> RunQuotaResponse:
    """An org admin's own limits, each in place of the server's default."""
    RequestAudit.of(request).add_detail(body)
    return await RunLimits().set_quota(authority.org_id, body, by_user_id=authority.user_id)
