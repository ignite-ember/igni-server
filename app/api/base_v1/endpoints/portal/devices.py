"""`/v1/portal/devices`: the organisation's phones, for its admins to see and revoke (docs/devices.md).

A phone's keys sign its owner's decisions, so a lost phone or a leaver's
is a credential still out there. An admin lists the organisation's
phones, or one person's, and revokes any of them. Admins only, and not a
session an API key bought, as for a person's own phones. A revocation is
audited, like every portal change.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from app.api.base_v1.schema.audit_detail import DeviceRevokedByAdminAudit
from app.api.base_v1.schema.devices import OrganisationDeviceList
from app.api.base_v1.schema.portal.user import PortalUser
from app.middlewares.request_audit import RequestAudit
from app.security.api_key_sessions import no_api_key_session
from app.security.portal_auth import require_admin
from app.services.devices.administration import OrganisationDevices

router = APIRouter(prefix='/devices', dependencies=[Depends(no_api_key_session)])


@router.get('', response_model=OrganisationDeviceList)
async def organisation_devices(
    user_id: str | None = Query(default=None, description='Only this person’s phones.'),
    revoked: bool = Query(default=False, description='The revoked phones too, with who revoked each and when.'),
    admin: PortalUser = Depends(require_admin),
) -> OrganisationDeviceList:
    """The organisation's phones that are not revoked, oldest first; the revoked ones too if asked."""
    return await OrganisationDevices().listed(admin, user_id=user_id, revoked=revoked)


@router.delete(
    '/{device_id}',
    status_code=status.HTTP_204_NO_CONTENT,
    responses={404: {'description': 'No such phone in this organisation, or it is revoked already'}},
)
async def revoke_device(request: Request, device_id: str, admin: PortalUser = Depends(require_admin)) -> Response:
    """Revoke anybody's phone: its keys verify nothing from now on. Decisions it signed before stay valid."""
    audit = RequestAudit.of(request)
    audit.set_target(target_type='device', target_id=device_id)
    revoked = await OrganisationDevices().revoke(admin, device_id)
    if revoked is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such phone')
    audit.add_detail(DeviceRevokedByAdminAudit(platform=revoked.platform, name=revoked.name, user_id=revoked.user_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
