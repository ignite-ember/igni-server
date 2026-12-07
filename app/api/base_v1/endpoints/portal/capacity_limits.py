"""How many workspaces may run at once: the server's defaults, an organisation's, an app's, a profile's (§11.5)."""

from fastapi import APIRouter, Depends, Request

from app.api.base_v1.schema.capacity_audit import (
    AppCapacityBefore,
    CapacityCapsBefore,
    OrgCapacityBefore,
    OrgCapacityOwnBefore,
    ProfileCapacityBefore,
)
from app.api.base_v1.schema.capacity_limits import (
    AppCapacityBody,
    AppCapacityResponse,
    CapacityCapsBody,
    CapacityCapsResponse,
    OrgCapacityBody,
    OrgCapacityOwnBody,
    OrgCapacityResponse,
    ProfileCapacityBody,
    ProfileCapacityResponse,
)
from app.api.base_v1.schema.portal.user import PortalAccount, PortalUser
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.portal_auth import require_admin
from app.security.super_admin import require_super_admin
from app.services.cloud.capacity_limit_refusals import CapacityLimitRefusals
from app.services.cloud.capacity_scoped_settings import CapacityScopedSettings
from app.services.cloud.capacity_settings import CapacitySettings

router = APIRouter()


@router.get('/capacity-caps', response_model=CapacityCapsResponse)
async def get_caps(_admin: PortalAccount = Depends(require_super_admin)) -> CapacityCapsResponse:
    return await CapacitySettings().caps()


@router.put('/capacity-caps', response_model=CapacityCapsResponse)
async def set_caps(
    request: Request, body: CapacityCapsBody, admin: PortalAccount = Depends(require_super_admin)
) -> CapacityCapsResponse:
    settings = CapacitySettings()
    audit = RequestAudit.of(request)
    audit.set_target(target_type='platform_capacity_caps', target_id='1')
    audit.add_detail(body)
    audit.add_detail(CapacityCapsBefore(before=await settings.caps_body()))
    return await settings.set_caps(body, by_user_id=admin.user_id)


@router.get('/orgs/{org_id}/capacity', response_model=OrgCapacityResponse)
async def get_org(authority: OrgAuthority = Depends(require_org_authority)) -> OrgCapacityResponse:
    """The organisation's values as stored and in effect, the server's under them, and what runs and waits now."""
    return await CapacitySettings().org(authority.org_id)


@router.put('/orgs/{org_id}/capacity/own', response_model=OrgCapacityResponse)
async def set_own(
    request: Request, body: OrgCapacityOwnBody, authority: OrgAuthority = Depends(require_org_authority)
) -> OrgCapacityResponse:
    """The organisation's own limit, at most the ceiling its server's administrator set."""
    settings = CapacitySettings()
    with CapacityLimitRefusals():
        stored = await settings.org_stored(authority.org_id)
        audit = RequestAudit.of(request)
        audit.set_target(target_type='org_capacity_own', target_id=authority.org_id)
        audit.add_detail(body)
        audit.add_detail(OrgCapacityOwnBefore(before=OrgCapacityOwnBody(own_max_running=stored.own_max_running)))
        return await settings.set_own(authority.org_id, body, by_user_id=authority.user_id)


@router.put('/orgs/{org_id}/capacity', response_model=OrgCapacityResponse)
async def set_org(
    request: Request, org_id: str, body: OrgCapacityBody, admin: PortalAccount = Depends(require_super_admin)
) -> OrgCapacityResponse:
    """A super admin's values for the organisation: its ceiling, people, priority, apps' range and longest wait."""
    settings = CapacitySettings()
    with CapacityLimitRefusals():
        stored = await settings.org_stored(org_id)
        audit = RequestAudit.of(request)
        audit.set_target(target_type='org_capacity_quota', target_id=org_id)
        audit.add_detail(body)
        audit.add_detail(OrgCapacityBefore(before=OrgCapacityBody(**stored.model_dump(exclude={'own_max_running'}))))
        return await settings.set_org(org_id, body, by_user_id=admin.user_id)


@router.get('/apps/{app_id}/capacity', response_model=AppCapacityResponse)
async def get_app(app_id: str, current_user: PortalUser = Depends(require_admin)) -> AppCapacityResponse:
    with CapacityLimitRefusals():
        return await CapacityScopedSettings().app(current_user.org_id, app_id)


@router.put('/apps/{app_id}/capacity', response_model=AppCapacityResponse)
async def set_app(
    request: Request, app_id: str, body: AppCapacityBody, current_user: PortalUser = Depends(require_admin)
) -> AppCapacityResponse:
    """The app's own limit, its spaces included, at most the organisation's; its priority within the range."""
    settings = CapacityScopedSettings()
    audit = RequestAudit.of(request)
    audit.set_target(target_type='org_app_capacity', target_id=app_id)
    audit.add_detail(body)
    audit.add_detail(AppCapacityBefore(before=await settings.app_stored(current_user.org_id, app_id)))
    with CapacityLimitRefusals():
        return await settings.set_app(current_user.org_id, app_id, body)


@router.get('/orgs/{org_id}/vm-profiles/{profile_id}/capacity', response_model=ProfileCapacityResponse)
async def get_profile(
    profile_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> ProfileCapacityResponse:
    with CapacityLimitRefusals():
        return await CapacityScopedSettings().profile(authority.org_id, profile_id)


@router.put('/orgs/{org_id}/vm-profiles/{profile_id}/capacity', response_model=ProfileCapacityResponse)
async def set_profile(
    request: Request,
    profile_id: str,
    body: ProfileCapacityBody,
    authority: OrgAuthority = Depends(require_org_authority),
) -> ProfileCapacityResponse:
    """The profile's own limit, at most the organisation's; saved alone, never re-saving the profile."""
    settings = CapacityScopedSettings()
    audit = RequestAudit.of(request)
    audit.set_target(target_type='vm_profile_capacity', target_id=profile_id)
    audit.add_detail(body)
    audit.add_detail(ProfileCapacityBefore(before=await settings.profile_stored(authority.org_id, profile_id)))
    with CapacityLimitRefusals():
        return await settings.set_profile(authority.org_id, profile_id, body)
