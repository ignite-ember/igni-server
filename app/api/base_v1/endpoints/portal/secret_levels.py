"""What an admin decides about secrets at a level: the organisation's own, locks, and sealed secrets only.

A locked secret cannot be replaced at a level below it, and one already
there is ignored. A group or a VM profile may take sealed secrets only: no
new normal secret is then stored at it or below it (`docs/service-identity.md`
§17.5).
"""

from fastapi import APIRouter, Depends, Request, Response, status

from app.api.base_v1.endpoints.portal.secrets import put_secret, remove_secret
from app.api.base_v1.schema.named_secrets import (
    NamedSecretList,
    NamedSecretRecord,
    SealedOnlyBody,
    SecretLockBody,
    SecretServices,
    SecretValue,
)
from app.api.base_v1.schema.portal.user import PortalUser
from app.api.base_v1.secret_route import SecretRoute
from app.db.sql.schemas.secret_scope import SecretScope
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.portal_auth import get_current_portal_user, require_admin
from app.services.cloud.named_secrets import NamedSecrets
from app.services.cloud.secret_audit import SecretAudit
from app.services.cloud.secret_levels import SecretLevels
from app.services.cloud.secret_refusals import SecretRefusals
from app.services.cloud.secret_writes import SecretWrites

router = APIRouter(route_class=SecretRoute)


async def _lock(request: Request, org_id: str, scope: SecretScope, name: str, body: SecretLockBody) -> Response:
    with SecretRefusals():
        await SecretWrites().lock(org_id, scope, name, locked=body.locked)
    SecretAudit.locked(request, scope, name, locked=body.locked)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _sealed_only(request: Request, org_id: str, scope: SecretScope, body: SealedOnlyBody) -> Response:
    await SecretWrites().set_sealed_only(org_id, scope, sealed_only=body.sealed_only)
    SecretAudit.sealed_only(request, scope, sealed_only=body.sealed_only)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get('/secret-services', response_model=SecretServices)
async def secret_services(current_user: PortalUser = Depends(get_current_portal_user)) -> SecretServices:
    """The services a sealed secret may name: those the caller's organisation approves."""
    return await SecretWrites().services(current_user.org_id)


@router.get('/orgs/{org_id}/secret-services', response_model=SecretServices)
async def organisation_secret_services(authority: OrgAuthority = Depends(require_org_authority)) -> SecretServices:
    """The services a sealed secret of this organisation may name."""
    return await SecretWrites().services(authority.org_id)


@router.get('/orgs/{org_id}/secrets', response_model=NamedSecretList)
async def organisation_secrets(authority: OrgAuthority = Depends(require_org_authority)) -> NamedSecretList:
    """The organisation's own secrets, the earliest level: every cloud VM gets the normal ones. Never a value."""
    return await NamedSecrets().names(authority.org_id, SecretLevels.organisation(authority.org_id))


@router.put('/orgs/{org_id}/secrets/{name}', response_model=NamedSecretRecord)
async def put_organisation_secret(
    request: Request,
    response: Response,
    name: str,
    body: SecretValue,
    authority: OrgAuthority = Depends(require_org_authority),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    scope = SecretLevels.organisation(authority.org_id)
    return await put_secret(request, response, authority.org_id, scope, name, body, authority.user_id)


@router.delete('/orgs/{org_id}/secrets/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_organisation_secret(
    request: Request, name: str, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    return await remove_secret(request, authority.org_id, SecretLevels.organisation(authority.org_id), name)


@router.put('/orgs/{org_id}/secrets/{name}/lock', status_code=status.HTTP_204_NO_CONTENT)
async def lock_organisation_secret(
    request: Request, name: str, body: SecretLockBody, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    """Lock it against every level below, or unlock it."""
    return await _lock(request, authority.org_id, SecretLevels.organisation(authority.org_id), name, body)


@router.put('/orgs/{org_id}/vm-profiles/{profile_id}/secrets/{name}/lock', status_code=status.HTTP_204_NO_CONTENT)
async def lock_profile_secret(
    request: Request,
    profile_id: str,
    name: str,
    body: SecretLockBody,
    authority: OrgAuthority = Depends(require_org_authority),
) -> Response:
    """Lock it against its groups, apps, spaces and people, or unlock it."""
    with SecretRefusals():
        scope = await NamedSecrets().profile(authority.org_id, profile_id)
    return await _lock(request, authority.org_id, scope, name, body)


@router.put('/groups/{group_id}/secrets/{name}/lock', status_code=status.HTTP_204_NO_CONTENT)
async def lock_group_secret(
    request: Request, group_id: str, name: str, body: SecretLockBody, current_user: PortalUser = Depends(require_admin)
) -> Response:
    """Lock it against the group's apps, spaces and people, or unlock it."""
    with SecretRefusals():
        scope = await NamedSecrets().group(current_user.org_id, group_id)
    return await _lock(request, current_user.org_id, scope, name, body)


@router.put('/orgs/{org_id}/vm-profiles/{profile_id}/sealed-only', status_code=status.HTTP_204_NO_CONTENT)
async def set_profile_sealed_only(
    request: Request,
    profile_id: str,
    body: SealedOnlyBody,
    authority: OrgAuthority = Depends(require_org_authority),
) -> Response:
    """Whether new secrets of the VM profile, and of everything that runs on it, must be sealed."""
    with SecretRefusals():
        scope = await NamedSecrets().profile(authority.org_id, profile_id)
    return await _sealed_only(request, authority.org_id, scope, body)


@router.put('/groups/{group_id}/sealed-only', status_code=status.HTTP_204_NO_CONTENT)
async def set_group_sealed_only(
    request: Request, group_id: str, body: SealedOnlyBody, current_user: PortalUser = Depends(require_admin)
) -> Response:
    """Whether new secrets of the group, and of its apps, spaces and people, must be sealed."""
    with SecretRefusals():
        scope = await NamedSecrets().group(current_user.org_id, group_id)
    return await _sealed_only(request, current_user.org_id, scope, body)
