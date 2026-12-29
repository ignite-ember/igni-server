"""`/v1/me/devices`: a person's phones, each registered from igni mobile with two attested signing keys.

The person's own signed-in session only: not an app, a space or a cloud
VM, and not a session an API key bought, because a registered phone's
keys are a credential (docs/devices.md). Every registration, refusal and
revocation is audited, and a phone's push token when it is new or
changed, not each time igni sends it again.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from fastapi.security import OAuth2PasswordBearer

from app.api.base_v1.schema.audit_detail import (
    DevicePushTokenAudit,
    DeviceRefusedAudit,
    DeviceRegisteredAudit,
    DeviceRevokedAudit,
)
from app.api.base_v1.schema.devices import (
    DeviceChallenge,
    DeviceList,
    DevicePushToken,
    DeviceRefusal,
    DeviceRegistered,
    DeviceRegistration,
)
from app.config import settings
from app.middlewares.request_audit import RequestAudit
from app.security.api_key_sessions import no_api_key_session
from app.security.producer import ProducerCaller, require_desktop_person
from app.services.auth.jwt_service import JWTService
from app.services.devices.android_key_attestation import AndroidKeyVerifier
from app.services.devices.app_attest import AppAttestVerifier
from app.services.devices.attestations import Attestations
from app.services.devices.errors import DeviceRegistrationRefused
from app.services.devices.registrations import DeviceRegistrations
from app.services.devices.trust_roots import AttestationRoots

router = APIRouter(prefix='/me/devices', dependencies=[Depends(no_api_key_session)])

_bearer = OAuth2PasswordBearer(tokenUrl='/v1/oauth/token', auto_error=False)

_REFUSALS: dict[int | str, dict[str, object]] = {
    403: {'description': 'Not a person’s own signed-in session'},
    409: {
        'model': DeviceRefusal,
        'description': 'The challenge is spent or unknown, a key is taken, or too many phones',
    },
    422: {
        'model': DeviceRefusal,
        'description': '`attestation_refused`: the attestation does not show a trusted phone',
    },
}


async def session_issued_at(token: str | None = Depends(_bearer)) -> int:
    """The `iat` of the session asking, which a challenge is tied to."""
    return JWTService().decode_token(token or '').issued_at or 0


def attestation_roots() -> AttestationRoots:
    """The bundled vendor roots; a test overrides this dependency with its own."""
    return AttestationRoots.bundled()


def registrations(roots: AttestationRoots = Depends(attestation_roots)) -> DeviceRegistrations:
    attestations = Attestations(
        android=AndroidKeyVerifier(roots.google, signer_fingerprints=settings.mobile_android_cert_fingerprints),
        apple=AppAttestVerifier(
            roots.apple, team_id=settings.mobile_ios_team_id, environment=settings.mobile_app_attest_environment
        ),
        allow_unattested=settings.mobile_allow_unattested_devices,
    )
    return DeviceRegistrations(attestations=attestations)


@router.post('/challenge', response_model=DeviceChallenge)
async def device_challenge(
    response: Response,
    caller: ProducerCaller = Depends(require_desktop_person),
    issued_at: int = Depends(session_issued_at),
    service: DeviceRegistrations = Depends(registrations),
) -> DeviceChallenge:
    """A one-time value for this session's next registration, good for `expires_in` seconds."""
    response.headers['Cache-Control'] = 'no-store'
    try:
        return await service.challenge(caller, session_issued_at=issued_at)
    except DeviceRegistrationRefused as refused:
        raise HTTPException(status_code=refused.status_code, detail=refused.refusal.detail) from refused


@router.post('', response_model=DeviceRegistered, status_code=status.HTTP_201_CREATED, responses=_REFUSALS)
async def register_device(
    request: Request,
    body: DeviceRegistration,
    caller: ProducerCaller = Depends(require_desktop_person),
    issued_at: int = Depends(session_issued_at),
    service: DeviceRegistrations = Depends(registrations),
) -> Response:
    """Register this phone: its two public keys, attested, against a challenge from this session."""
    audit = RequestAudit.of(request)
    try:
        registered, attested = await service.register(caller, body, session_issued_at=issued_at)
    except DeviceRegistrationRefused as refused:
        audit.add_detail(
            DeviceRefusedAudit(
                platform=body.platform,
                attestation=body.attestation.format,
                error=refused.refusal.error,
                detail=refused.refusal.detail,
            )
        )
        return JSONResponse(status_code=refused.status_code, content=refused.refusal.model_dump())
    audit.set_target(target_type='device', target_id=registered.id)
    audit.add_detail(
        DeviceRegisteredAudit(
            platform=registered.platform,
            attestation=body.attestation.format,
            attested=attested.attested,
            security_level=attested.security_level,
            quick_kid=registered.kids.quick,
            strong_kid=registered.kids.strong,
        )
    )
    return JSONResponse(status_code=status.HTTP_201_CREATED, content=registered.model_dump(mode='json'))


@router.get('', response_model=DeviceList)
async def my_devices(
    response: Response,
    caller: ProducerCaller = Depends(require_desktop_person),
    service: DeviceRegistrations = Depends(registrations),
) -> DeviceList:
    """The person's phones that are not revoked, oldest first."""
    response.headers['Cache-Control'] = 'no-store'
    return await service.listed(caller)


@router.delete(
    '/{device_id}',
    status_code=status.HTTP_204_NO_CONTENT,
    responses={404: {'description': 'No such phone, or it is revoked already'}},
)
async def revoke_device(
    request: Request,
    device_id: str,
    caller: ProducerCaller = Depends(require_desktop_person),
    service: DeviceRegistrations = Depends(registrations),
) -> Response:
    """Revoke one of the person's phones: its keys verify nothing from now on. The record stays."""
    RequestAudit.of(request).set_target(target_type='device', target_id=device_id)
    revoked = await service.revoke(caller, device_id)
    if revoked is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such phone')
    RequestAudit.of(request).add_detail(DeviceRevokedAudit(platform=revoked.platform, name=revoked.name))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    '/{device_id}/push',
    status_code=status.HTTP_204_NO_CONTENT,
    responses={404: {'description': 'No such phone, it is revoked, or this server sends no pushes'}},
)
async def give_push_token(
    request: Request,
    device_id: str,
    body: DevicePushToken,
    caller: ProducerCaller = Depends(require_desktop_person),
    service: DeviceRegistrations = Depends(registrations),
) -> Response:
    """Where igni's push relay reaches this phone, which igni sends each time it runs (SRV-7, docs/devices.md).

    A server that sends no pushes (`PUSH_RELAY_ENABLED` off, no
    `PUSH_RELAY_URL` or `PUSH_RELAY_KEY`, or `IGNI_AIR_GAPPED`) answers 404 and keeps nothing,
    which igni mobile takes to mean no pushes.
    """
    if not settings.push_relay_on:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='This server sends no pushes')
    changed = await service.give_push_token(caller, device_id, body)
    if changed is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such phone')
    if changed:
        audit = RequestAudit.of(request)
        audit.record_regardless()
        audit.set_target(target_type='device', target_id=device_id)
        audit.add_detail(
            DevicePushTokenAudit(
                provider=body.provider, environment=body.environment if body.provider == 'apns' else None
            )
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
