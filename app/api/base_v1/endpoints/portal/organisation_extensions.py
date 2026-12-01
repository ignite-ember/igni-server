"""An organisation's own approval of the extensions the super admin made available to the server.

The organisation is in the path: its admin acts in theirs, a super admin in any (`require_org_authority`).
"""

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.api.base_v1.schema.audit_detail import OrganisationExtensionDecisionAudit
from app.api.base_v1.schema.portal.organisation_extensions import OrganisationExtension, OrganisationExtensionList
from app.db.sql.organizations import OrganizationDB
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.portal.organisation_extension_errors import ExtensionNotAvailable
from app.services.portal.organisation_extensions import OrganisationExtensions

router = APIRouter()


@router.get('/orgs/{org_id}/extensions', response_model=OrganisationExtensionList)
async def list_organisation_extensions(
    authority: OrgAuthority = Depends(require_org_authority),
) -> OrganisationExtensionList:
    """Every extension approved for the server, each with whether this organisation approved it."""
    return await OrganisationExtensions().listing(authority.org_id)


@router.post('/orgs/{org_id}/extensions/{client_id}/approve', response_model=OrganisationExtension)
async def approve_organisation_extension(
    request: Request, client_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> OrganisationExtension:
    """Let the extension act in this organisation; its groups may then switch it on."""
    try:
        decided = await OrganisationExtensions().approve(authority.org_id, client_id, by_user_id=authority.user_id)
    except ExtensionNotAvailable as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    await _audit(request, authority, decided=decided, decision='approved')
    return decided


@router.post('/orgs/{org_id}/extensions/{client_id}/revoke', response_model=OrganisationExtension)
async def revoke_organisation_extension(
    request: Request, client_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> OrganisationExtension:
    """Stop the extension acting in this organisation at once; its tokens for it are refused."""
    try:
        decided = await OrganisationExtensions().revoke(authority.org_id, client_id, by_user_id=authority.user_id)
    except ExtensionNotAvailable as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    await _audit(request, authority, decided=decided, decision='revoked')
    return decided


async def _audit(request: Request, authority: OrgAuthority, *, decided: OrganisationExtension, decision: str) -> None:
    audit = RequestAudit.of(request)
    org = await OrganizationDB().get_by_id(authority.org_id)
    audit.attribute_to(user_id=audit.actor.user_id, email=audit.actor.email, org_id=authority.org_id)
    audit.set_target(target_type='registered_client', target_id=decided.client_id)
    audit.add_detail(
        OrganisationExtensionDecisionAudit(
            org_id=authority.org_id,
            organisation=str(org.display_name or org.slug) if org is not None else authority.org_id,
            client=decided.name,
            extension=decided.extension.extension_id if decided.extension is not None else None,
            decision=decision,
        )
    )
