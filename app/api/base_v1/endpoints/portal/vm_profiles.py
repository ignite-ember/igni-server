"""VM profiles on the portal, the platform's caps, and an organisation's quota.

Profiles name their organisation in the path: an org admin works in
theirs, a super admin in any (`require_org_authority`). The caps are the
super admin's alone. See `docs/service-identity.md` §12.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.base_v1.schema.approve_build_paths import ApproveBuildPaths
from app.api.base_v1.schema.audit_detail import (
    GroupSpaceProfilesAudit,
    PathsChange,
    ProfilePrivilegedPathsAudit,
    VmProfileAssignedAudit,
    VmProfileDecisionAudit,
    VmProfileSavedAudit,
)
from app.api.base_v1.schema.portal.user import PortalAccount
from app.api.base_v1.schema.vm_profile_requests import (
    ApproveVmProfileRequest,
    RejectVmProfileRequest,
    VmProfileRequestList,
    VmProfileRequestRecord,
)
from app.api.base_v1.schema.vm_profile_saved import VmProfileSaved
from app.api.base_v1.schema.vm_profiles import (
    AssignVmProfile,
    GroupSpaceProfiles,
    GroupSpaceProfilesBody,
    OrgOwnAwakeBody,
    OrgVmQuotaBody,
    OrgVmQuotaResponse,
    PlatformVmCapsBody,
    PlatformVmCapsResponse,
    ServerAwakeAllowance,
    VmProfileResponse,
    VmProfileSettings,
    VmProfilesOverview,
)
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.portal_auth import get_current_account
from app.security.super_admin import require_super_admin
from app.services.cloud.vm_caps import VmCaps
from app.services.cloud.vm_profile_refusals import VmProfileRefusals
from app.services.cloud.vm_profile_request_refusals import VmProfileRequestRefusals
from app.services.cloud.vm_profile_requests import VmProfileRequests
from app.services.cloud.vm_profiles import VmProfiles
from app.services.cloud.vm_quotas import AboveTheCeiling, VmQuotas

router = APIRouter()


@router.get('/vm-caps', response_model=PlatformVmCapsResponse)
async def get_caps(_account: PortalAccount = Depends(get_current_account)) -> PlatformVmCapsResponse:
    """The platform's caps on every profile. Anybody signed in may read them."""
    return await VmCaps().get()


@router.put('/vm-caps', response_model=PlatformVmCapsResponse)
async def set_caps(
    request: Request, body: PlatformVmCapsBody, admin: PortalAccount = Depends(require_super_admin)
) -> PlatformVmCapsResponse:
    RequestAudit.of(request).set_target(target_type='platform_vm_caps', target_id='1')
    RequestAudit.of(request).add_detail(body)
    return await VmCaps().set(body, by_user_id=admin.user_id)


@router.get('/orgs/{org_id}/vm-profiles', response_model=VmProfilesOverview)
async def overview(authority: OrgAuthority = Depends(require_org_authority)) -> VmProfilesOverview:
    """The organisation's profiles, the caps and quota, and which group and app has which."""
    return await VmProfiles().overview(authority.org_id)


@router.get('/orgs/{org_id}/vm-profiles/{profile_id}', response_model=VmProfileResponse)
async def get_profile(profile_id: str, authority: OrgAuthority = Depends(require_org_authority)) -> VmProfileResponse:
    """One profile, as the list gives it, with its last build; 404 when the organisation has none by that id."""
    with VmProfileRefusals():
        return await VmProfiles().one(authority.org_id, profile_id)


def _audit_saved(request: Request, saved: VmProfileSaved) -> None:
    """The profile saved, and its privileged paths' change when they changed."""
    profile = saved.profile
    RequestAudit.of(request).set_target(target_type='vm_profile', target_id=profile.id)
    RequestAudit.of(request).add_detail(
        VmProfileSavedAudit(
            name=profile.name,
            version=profile.version,
            internet=profile.internet,
            egress_hosts=[entry.host for entry in profile.egress_hosts],
            docker=profile.docker,
            terminal=profile.terminal,
            files=profile.files,
        )
    )
    if profile.privileged_paths != saved.privileged_paths_before:
        RequestAudit.of(request).add_detail(
            ProfilePrivilegedPathsAudit(
                privileged_paths=PathsChange(was=saved.privileged_paths_before, now=profile.privileged_paths)
            )
        )


@router.post('/orgs/{org_id}/vm-profiles', response_model=VmProfileResponse, status_code=status.HTTP_201_CREATED)
async def create_profile(
    request: Request, body: VmProfileSettings, authority: OrgAuthority = Depends(require_org_authority)
) -> VmProfileResponse:
    """A new profile. Only a super admin lists privileged paths on it (§12.5)."""
    with VmProfileRefusals():
        saved = await VmProfiles().create(
            authority.org_id, body, by_user_id=authority.user_id, may_grant=authority.is_super_admin
        )
    _audit_saved(request, saved)
    return saved.profile


@router.put('/orgs/{org_id}/vm-profiles/{profile_id}', response_model=VmProfileResponse)
async def replace_profile(
    request: Request,
    profile_id: str,
    body: VmProfileSettings,
    authority: OrgAuthority = Depends(require_org_authority),
) -> VmProfileResponse:
    """Every setting. Privileged paths left out are kept; only a super admin adds one, an org admin may remove."""
    with VmProfileRefusals():
        saved = await VmProfiles().replace(
            authority.org_id, profile_id, body, by_user_id=authority.user_id, may_grant=authority.is_super_admin
        )
    _audit_saved(request, saved)
    return saved.profile


@router.post('/orgs/{org_id}/vm-profiles/{profile_id}/approve-build-paths', response_model=VmProfileResponse)
async def approve_build_paths(
    request: Request,
    org_id: str,
    profile_id: str,
    body: ApproveBuildPaths,
    admin: PortalAccount = Depends(require_super_admin),
) -> VmProfileResponse:
    """Add exactly the privileged paths the profile's refused build is waiting for; 409 if they differ."""
    authority = await require_org_authority(org_id, admin)
    with VmProfileRefusals():
        saved = await VmProfiles().approve_build_paths(
            authority.org_id, profile_id, body.paths, by_user_id=admin.user_id
        )
    _audit_saved(request, saved)
    return saved.profile


@router.post(
    '/orgs/{org_id}/vm-profiles/{profile_id}/layer-rebuild',
    response_model=VmProfileResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def rebuild_layer(
    request: Request, profile_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> VmProfileResponse:
    """Build the profile's failed layer again (Fleet hears of it on the producers feed); 409 unless it failed."""
    RequestAudit.of(request).set_target(target_type='vm_profile', target_id=profile_id)
    with VmProfileRefusals():
        return await VmProfiles().rebuild_layer(authority.org_id, profile_id)


@router.delete('/orgs/{org_id}/vm-profiles/{profile_id}', status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(
    request: Request, profile_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    with VmProfileRefusals():
        await VmProfiles().delete(authority.org_id, profile_id)
    RequestAudit.of(request).set_target(target_type='vm_profile', target_id=profile_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put('/orgs/{org_id}/groups/{group_id}/vm-profile', status_code=status.HTTP_204_NO_CONTENT)
async def assign_group(
    request: Request, group_id: str, body: AssignVmProfile, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    with VmProfileRefusals():
        await VmProfiles().assign_group(authority.org_id, group_id, body.profile_id)
    RequestAudit.of(request).add_detail(VmProfileAssignedAudit(vm_profile_id=body.profile_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put('/orgs/{org_id}/groups/{group_id}/space-profiles', response_model=GroupSpaceProfiles)
async def set_group_space_profiles(
    request: Request,
    group_id: str,
    body: GroupSpaceProfilesBody,
    authority: OrgAuthority = Depends(require_org_authority),
) -> GroupSpaceProfiles:
    """The profiles the group's people may pick for a further space, and how many spaces each may keep (§12.9).

    Both, whole: a profile left out is taken off the list. 404 for a group or a profile not in the organisation.
    """
    with VmProfileRefusals():
        stored = await VmProfiles().set_space_profiles(authority.org_id, group_id, body)
    RequestAudit.of(request).add_detail(
        GroupSpaceProfilesAudit(space_profile_ids=stored.space_profile_ids, max_spaces=stored.max_spaces)
    )
    return stored


@router.put('/orgs/{org_id}/apps/{app_id}/vm-profile', status_code=status.HTTP_204_NO_CONTENT)
async def assign_app(
    request: Request, app_id: str, body: AssignVmProfile, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    with VmProfileRefusals():
        await VmProfiles().assign_app(authority.org_id, app_id, body.profile_id)
    RequestAudit.of(request).set_target(target_type='app', target_id=app_id)
    RequestAudit.of(request).add_detail(VmProfileAssignedAudit(vm_profile_id=body.profile_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get('/orgs/{org_id}/vm-profile-requests', response_model=VmProfileRequestList)
async def requests(authority: OrgAuthority = Depends(require_org_authority)) -> VmProfileRequestList:
    """What apps and extensions ask their VMs to get — exactly what would run — pending first (§12.3)."""
    return VmProfileRequestList(requests=await VmProfileRequests().all(authority.org_id))


def _audit_decision(request: Request, record: VmProfileRequestRecord) -> None:
    RequestAudit.of(request).set_target(target_type='vm_profile_request', target_id=record.id)
    RequestAudit.of(request).add_detail(
        VmProfileDecisionAudit(
            subject=f'{record.subject.kind}:{record.subject.id}',
            state=record.state,
            version=record.version,
            packages_version=record.packages_version,
            internet=record.requested.internet,
            terminal=record.requested.terminal,
            profile_id=record.profile_id,
        )
    )


@router.post('/orgs/{org_id}/vm-profile-requests/{request_id}/approve', response_model=VmProfileRequestRecord)
async def approve_request(
    request: Request,
    request_id: str,
    body: ApproveVmProfileRequest,
    authority: OrgAuthority = Depends(require_org_authority),
) -> VmProfileRequestRecord:
    """The version read becomes a profile; an app's is given to the app. 409 if it changed since."""
    with VmProfileRequestRefusals(), VmProfileRefusals():
        record = await VmProfileRequests().approve(authority, request_id=request_id, version=body.version)
    _audit_decision(request, record)
    return record


@router.post('/orgs/{org_id}/vm-profile-requests/{request_id}/reject', response_model=VmProfileRequestRecord)
async def reject_request(
    request: Request,
    request_id: str,
    body: RejectVmProfileRequest,
    authority: OrgAuthority = Depends(require_org_authority),
) -> VmProfileRequestRecord:
    """Nothing runs; the VM keeps the profile it has."""
    with VmProfileRequestRefusals():
        record = await VmProfileRequests().reject(authority, request_id=request_id, reason=body.reason)
    _audit_decision(request, record)
    return record


@router.get('/orgs/{org_id}/vm-quota', response_model=OrgVmQuotaResponse)
async def get_quota(authority: OrgAuthority = Depends(require_org_authority)) -> OrgVmQuotaResponse:
    return await VmQuotas().get(authority.org_id)


@router.put('/orgs/{org_id}/vm-quota', response_model=OrgVmQuotaResponse)
async def set_quota(
    request: Request, org_id: str, body: OrgVmQuotaBody, admin: PortalAccount = Depends(require_super_admin)
) -> OrgVmQuotaResponse:
    """The super admin's ceiling; the organisation's admins may set a lower allowance of their own."""
    authority = await require_org_authority(org_id, admin)
    RequestAudit.of(request).add_detail(body)
    return await VmQuotas().set(authority.org_id, body, by_user_id=admin.user_id)


@router.put('/orgs/{org_id}/vm-quota/own', response_model=OrgVmQuotaResponse)
async def set_own_quota(
    request: Request, body: OrgOwnAwakeBody, authority: OrgAuthority = Depends(require_org_authority)
) -> OrgVmQuotaResponse:
    """The organisation's own awake allowance: at most the ceiling; 422 above it."""
    RequestAudit.of(request).add_detail(body)
    try:
        return await VmQuotas().set_own(authority.org_id, body)
    except AboveTheCeiling as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.get('/awake-allowance', response_model=ServerAwakeAllowance)
async def get_server_awake_allowance(_admin: PortalAccount = Depends(require_super_admin)) -> ServerAwakeAllowance:
    return await VmQuotas().server_default()


@router.put('/awake-allowance', response_model=ServerAwakeAllowance)
async def set_server_awake_allowance(
    request: Request, body: ServerAwakeAllowance, _admin: PortalAccount = Depends(require_super_admin)
) -> ServerAwakeAllowance:
    """The server's default for every organisation without a ceiling of its own; enforced at once."""
    audit = RequestAudit.of(request)
    audit.set_target(target_type='platform_awake_allowance', target_id='1')
    audit.add_detail(body)
    return await VmQuotas().set_server_default(body)
