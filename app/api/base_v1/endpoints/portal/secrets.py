"""Named secrets on the portal: a group's, an app's, a VM profile's and a person's.

Org admin only, but for a person's own (`/me/secrets`), which any member
sets for themselves; an admin sets a member's under `/members/{user_id}`.
Names go out, values only come in: a value is never shown again after
saving. igni in the scope's cloud VMs gets them as environment variables
of its agents' shell commands (`GET /v1/me/secrets`); a person's, only in
that person's own cloud VM. A sealed one goes to no VM. The organisation's own,
locks and "sealed only" are in `secret_levels`.
"""

from fastapi import APIRouter, Depends, Request, Response, status

from app.api.base_v1.schema.named_secrets import NamedSecretList, NamedSecretRecord, SecretValue
from app.api.base_v1.schema.portal.user import PortalUser
from app.api.base_v1.secret_route import SecretRoute
from app.db.sql.schemas.secret_scope import SecretScope
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.portal_auth import get_current_portal_user, require_admin
from app.services.cloud.named_secrets import NamedSecrets
from app.services.cloud.secret_audit import SecretAudit
from app.services.cloud.secret_refusals import SecretRefusals
from app.services.cloud.secret_writes import SecretWrites

router = APIRouter(route_class=SecretRoute)


async def put_secret(
    request: Request, response: Response, org_id: str, scope: SecretScope, name: str, body: SecretValue, by_user_id: str
) -> NamedSecretRecord:
    """Store it and say so in the audit row: 201 for a new one."""
    with SecretRefusals():
        record, created = await SecretWrites().put(org_id, scope, name, body, by_user_id=by_user_id)
    SecretAudit.set(request, scope, record, created=created)
    if created:
        response.status_code = status.HTTP_201_CREATED
    return record


async def remove_secret(request: Request, org_id: str, scope: SecretScope, name: str) -> Response:
    """Delete it and say so in the audit row."""
    with SecretRefusals():
        await SecretWrites().remove(org_id, scope, name)
    SecretAudit.removed(request, scope, name)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get('/groups/{group_id}/secrets', response_model=NamedSecretList)
async def group_secrets(group_id: str, current_user: PortalUser = Depends(require_admin)) -> NamedSecretList:
    """The group's secrets by name, with who set each when. Never a value."""
    with SecretRefusals():
        scope = await NamedSecrets().group(current_user.org_id, group_id)
    return await NamedSecrets().names(current_user.org_id, scope)


@router.put('/groups/{group_id}/secrets/{name}', response_model=NamedSecretRecord)
async def put_group_secret(
    request: Request,
    response: Response,
    group_id: str,
    name: str,
    body: SecretValue,
    current_user: PortalUser = Depends(require_admin),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    with SecretRefusals():
        scope = await NamedSecrets().group(current_user.org_id, group_id)
    return await put_secret(request, response, current_user.org_id, scope, name, body, current_user.user_id)


@router.delete('/groups/{group_id}/secrets/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_group_secret(
    request: Request, group_id: str, name: str, current_user: PortalUser = Depends(require_admin)
) -> Response:
    with SecretRefusals():
        scope = await NamedSecrets().group(current_user.org_id, group_id)
    return await remove_secret(request, current_user.org_id, scope, name)


@router.get('/apps/{app_id}/secrets', response_model=NamedSecretList)
async def app_secrets(app_id: str, current_user: PortalUser = Depends(require_admin)) -> NamedSecretList:
    """The app's secrets by name, with who set each when. Never a value."""
    with SecretRefusals():
        scope = await NamedSecrets().app(current_user.org_id, app_id)
    return await NamedSecrets().names(current_user.org_id, scope)


@router.put('/apps/{app_id}/secrets/{name}', response_model=NamedSecretRecord)
async def put_app_secret(
    request: Request,
    response: Response,
    app_id: str,
    name: str,
    body: SecretValue,
    current_user: PortalUser = Depends(require_admin),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    with SecretRefusals():
        scope = await NamedSecrets().app(current_user.org_id, app_id)
    return await put_secret(request, response, current_user.org_id, scope, name, body, current_user.user_id)


@router.delete('/apps/{app_id}/secrets/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_app_secret(
    request: Request, app_id: str, name: str, current_user: PortalUser = Depends(require_admin)
) -> Response:
    with SecretRefusals():
        scope = await NamedSecrets().app(current_user.org_id, app_id)
    return await remove_secret(request, current_user.org_id, scope, name)


@router.get('/orgs/{org_id}/vm-profiles/{profile_id}/secrets', response_model=NamedSecretList)
async def profile_secrets(profile_id: str, authority: OrgAuthority = Depends(require_org_authority)) -> NamedSecretList:
    """The VM profile's secrets by name, with who set each when. Never a value."""
    with SecretRefusals():
        scope = await NamedSecrets().profile(authority.org_id, profile_id)
    return await NamedSecrets().names(authority.org_id, scope)


@router.put('/orgs/{org_id}/vm-profiles/{profile_id}/secrets/{name}', response_model=NamedSecretRecord)
async def put_profile_secret(
    request: Request,
    response: Response,
    profile_id: str,
    name: str,
    body: SecretValue,
    authority: OrgAuthority = Depends(require_org_authority),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    with SecretRefusals():
        scope = await NamedSecrets().profile(authority.org_id, profile_id)
    return await put_secret(request, response, authority.org_id, scope, name, body, authority.user_id)


@router.delete('/orgs/{org_id}/vm-profiles/{profile_id}/secrets/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_profile_secret(
    request: Request, profile_id: str, name: str, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    with SecretRefusals():
        scope = await NamedSecrets().profile(authority.org_id, profile_id)
    return await remove_secret(request, authority.org_id, scope, name)


@router.get('/me/secrets', response_model=NamedSecretList)
async def my_secrets(current_user: PortalUser = Depends(get_current_portal_user)) -> NamedSecretList:
    """The caller's own secrets by name, with who set each when. Never a value."""
    return await NamedSecrets().names(current_user.org_id, NamedSecrets.own(current_user.user_id))


@router.put('/me/secrets/{name}', response_model=NamedSecretRecord)
async def put_my_secret(
    request: Request,
    response: Response,
    name: str,
    body: SecretValue,
    current_user: PortalUser = Depends(get_current_portal_user),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    scope = NamedSecrets.own(current_user.user_id)
    return await put_secret(request, response, current_user.org_id, scope, name, body, current_user.user_id)


@router.delete('/me/secrets/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_my_secret(
    request: Request, name: str, current_user: PortalUser = Depends(get_current_portal_user)
) -> Response:
    return await remove_secret(request, current_user.org_id, NamedSecrets.own(current_user.user_id), name)


@router.get('/members/{user_id}/secrets', response_model=NamedSecretList)
async def member_secrets(user_id: str, current_user: PortalUser = Depends(require_admin)) -> NamedSecretList:
    """A member's own secrets by name, with who set each when. Never a value."""
    with SecretRefusals():
        scope = await NamedSecrets().member(current_user.org_id, user_id)
    return await NamedSecrets().names(current_user.org_id, scope)


@router.put('/members/{user_id}/secrets/{name}', response_model=NamedSecretRecord)
async def put_member_secret(
    request: Request,
    response: Response,
    user_id: str,
    name: str,
    body: SecretValue,
    current_user: PortalUser = Depends(require_admin),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    with SecretRefusals():
        scope = await NamedSecrets().member(current_user.org_id, user_id)
    return await put_secret(request, response, current_user.org_id, scope, name, body, current_user.user_id)


@router.delete('/members/{user_id}/secrets/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_member_secret(
    request: Request, user_id: str, name: str, current_user: PortalUser = Depends(require_admin)
) -> Response:
    with SecretRefusals():
        scope = await NamedSecrets().member(current_user.org_id, user_id)
    return await remove_secret(request, current_user.org_id, scope, name)
