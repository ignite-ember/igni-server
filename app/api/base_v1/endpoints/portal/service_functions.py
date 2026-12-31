"""A service's functions in an organisation, for its admins: what they reach, and a stop for all of them."""

from fastapi import APIRouter, Depends, Request, status

from app.api.base_v1.endpoints.identity.service_functions import Sha256
from app.api.base_v1.schema.audit_detail import FunctionAudit, FunctionRulesAudit
from app.api.base_v1.schema.functions import FunctionAddressesBody, FunctionsStoppedBody, OrganisationFunctions
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.functions.refusals import FunctionRefusals
from app.services.functions.service_functions import FunctionAdministration

router = APIRouter(prefix='/orgs/{org_id}/extensions/{client_id}/functions')


@router.get('', response_model=OrganisationFunctions)
async def service_functions(
    client_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> OrganisationFunctions:
    with FunctionRefusals():
        return await FunctionAdministration().listing(authority.org_id, client_id)


@router.put('/stopped', status_code=status.HTTP_204_NO_CONTENT)
async def stop_service_functions(
    request: Request,
    client_id: str,
    body: FunctionsStoppedBody,
    authority: OrgAuthority = Depends(require_org_authority),
) -> None:
    """Stop every function of the service here, those running too, or let them run again."""
    with FunctionRefusals():
        await FunctionAdministration().set_stopped(
            authority.org_id, client_id, stopped=body.stopped, by_user_id=authority.user_id
        )
    _audit(request, authority, client_id).add_detail(FunctionRulesAudit(stopped=body.stopped))


@router.put('/addresses', status_code=status.HTTP_204_NO_CONTENT)
async def set_function_addresses(
    request: Request,
    client_id: str,
    body: FunctionAddressesBody,
    authority: OrgAuthority = Depends(require_org_authority),
) -> None:
    """The systems its functions may reach though no sealed secret names them: this list replaces the last."""
    with FunctionRefusals():
        await FunctionAdministration().set_addresses(
            authority.org_id, client_id, addresses=body.addresses, by_user_id=authority.user_id
        )
    _audit(request, authority, client_id).add_detail(
        FunctionRulesAudit(addresses=[str(address) for address in body.addresses])
    )


@router.delete('/{sha256}', status_code=status.HTTP_204_NO_CONTENT)
async def delete_service_function(
    request: Request, client_id: str, sha256: Sha256, authority: OrgAuthority = Depends(require_org_authority)
) -> None:
    with FunctionRefusals():
        name = await FunctionAdministration().remove(authority.org_id, client_id, sha256)
    _audit(request, authority, client_id).add_detail(FunctionAudit(name=name, action='deleted', sha256=sha256))


def _audit(request: Request, authority: OrgAuthority, client_id: str) -> RequestAudit:
    audit = RequestAudit.of(request)
    audit.attribute_to(user_id=audit.actor.user_id, email=audit.actor.email, org_id=authority.org_id)
    audit.set_target(target_type='registered_client', target_id=client_id)
    return audit
