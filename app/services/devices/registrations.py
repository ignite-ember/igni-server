"""A person's phones: the challenge a registration spends, registering, listing and revoking (docs/devices.md)."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
import secrets

from fastapi import status

from app.api.base_v1.schema.devices import (
    AndroidKeyAttestation,
    DeviceChallenge,
    DeviceKids,
    DeviceList,
    DeviceRead,
    DeviceRefusal,
    DeviceRefusalError,
    DeviceRegistered,
    DeviceRegistration,
)
from app.db.redis.device_challenges import CHALLENGE_TTL_SECONDS, DeviceChallengeDB, PendingDeviceChallenge
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device, DeviceKey
from app.security.producer import ProducerCaller
from app.services.devices.attestations import Attestations, AttestedDevice
from app.services.devices.binding import DeviceBinding
from app.services.devices.errors import AttestationRefused, DeviceRegistrationRefused
from app.services.devices.revocation_list import AndroidRevocationList, RevocationListUnavailable

#: More phones than anyone carries; a cap on what one leaked session can register.
MAX_ACTIVE_DEVICES = 10


class DeviceRegistrations:
    def __init__(
        self,
        *,
        attestations: Attestations,
        devices: DevicesDB | None = None,
        challenges: DeviceChallengeDB | None = None,
        revocation_list: AndroidRevocationList | None = None,
    ) -> None:
        self._attestations = attestations
        self._devices = devices or DevicesDB()
        self._challenges = challenges or DeviceChallengeDB()
        self._revocation_list = revocation_list

    async def challenge(self, caller: ProducerCaller, *, session_issued_at: int) -> DeviceChallenge:
        pending = PendingDeviceChallenge(
            user_id=caller.id, org_id=self._org(caller), session_issued_at=session_issued_at
        )
        return DeviceChallenge(challenge=await self._challenges.issue(pending), expires_in=CHALLENGE_TTL_SECONDS)

    async def register(
        self, caller: ProducerCaller, registration: DeviceRegistration, *, session_issued_at: int
    ) -> tuple[DeviceRegistered, AttestedDevice]:
        """The registered device and what its attestation settled; DeviceRegistrationRefused saying why not."""
        org_id = self._org(caller)
        # Before the challenge is spent: a phone refused for want of the list may ask again with it.
        revoked = await self._revoked(registration)
        pending = await self._challenges.redeem(registration.challenge)
        if pending != PendingDeviceChallenge(user_id=caller.id, org_id=org_id, session_issued_at=session_issued_at):
            raise self._refused(
                'challenge_unknown',
                'That challenge is unknown, spent, expired or another session’s: ask for a new one.',
                status.HTTP_409_CONFLICT,
            )
        binding = DeviceBinding(registration.challenge, quick=registration.keys.quick, strong=registration.keys.strong)
        try:
            self._keys_hold_together(registration, binding)
            attested = self._attestations.check(registration, binding, revoked=revoked)
        except AttestationRefused as refused:
            raise self._refused(
                'attestation_refused', refused.reason, status.HTTP_422_UNPROCESSABLE_CONTENT
            ) from refused
        if await self._devices.count_active(org_id, caller.id) >= MAX_ACTIVE_DEVICES:
            raise self._refused(
                'too_many_devices',
                f'You have {MAX_ACTIVE_DEVICES} phones registered: remove one first.',
                status.HTTP_409_CONFLICT,
            )
        device, keys = self._rows(caller, registration, binding, attested)
        if not await self._devices.add(org_id, device, keys):
            raise self._refused('key_registered', 'One of these keys is registered already.', status.HTTP_409_CONFLICT)
        quick, strong = binding.kids
        registered = DeviceRegistered(
            id=device.id,
            platform=device.platform,
            name=device.name,
            created_at=device.created_at,
            attested=device.attested,
            kids=DeviceKids(quick=quick, strong=strong),
        )
        return registered, attested

    async def listed(self, caller: ProducerCaller) -> DeviceList:
        devices = await self._devices.active(self._org(caller), caller.id)
        return DeviceList(
            devices=[
                DeviceRead(id=d.id, platform=d.platform, name=d.name, created_at=d.created_at, attested=d.attested)
                for d in devices
            ]
        )

    async def revoke(self, caller: ProducerCaller, device_id: str) -> Device | None:
        """The device the person revoked; None when they have no such device, or it is revoked already."""
        return await self._devices.revoke(
            self._org(caller), user_id=caller.id, device_id=device_id, by=caller.id, at=datetime.now(timezone.utc)
        )

    async def _revoked(self, registration: DeviceRegistration) -> Mapping[int, str]:
        """Google's revocation list, for an Android key attestation where the deployment reads it."""
        if self._revocation_list is None or not isinstance(registration.attestation, AndroidKeyAttestation):
            return {}
        try:
            return await self._revocation_list.revoked()
        except RevocationListUnavailable as unavailable:
            raise self._refused(
                'revocation_list_unavailable',
                'This server checks Android phones against Google’s revocation list and could not read it: '
                'try again later.',
                status.HTTP_503_SERVICE_UNAVAILABLE,
            ) from unavailable

    @staticmethod
    def _org(caller: ProducerCaller) -> str:
        if caller.org_id is None:
            raise DeviceRegistrationRefused(
                DeviceRefusal(error='no_organisation', detail='Join an organisation before registering a phone.'),
                status_code=status.HTTP_403_FORBIDDEN,
            )
        return caller.org_id

    @staticmethod
    def _keys_hold_together(registration: DeviceRegistration, binding: DeviceBinding) -> None:
        keys = registration.keys
        for jwk, kid in ((keys.quick, binding.kids[0]), (keys.strong, binding.kids[1])):
            try:
                DeviceBinding.public_key(jwk)
            except ValueError as exc:
                raise AttestationRefused('a key is not a point on P-256') from exc
            if jwk.kid is not None and jwk.kid != kid:
                raise AttestationRefused("a key's kid is not its RFC 7638 thumbprint")
        if binding.kids[0] == binding.kids[1]:
            raise AttestationRefused('the quick and strong keys are the same key')

    @staticmethod
    def _rows(
        caller: ProducerCaller, registration: DeviceRegistration, binding: DeviceBinding, attested: AttestedDevice
    ) -> tuple[Device, list[DeviceKey]]:
        device = Device(
            id=f'dev_{secrets.token_urlsafe(12)}',
            user_id=caller.id,
            platform=registration.platform,
            name=registration.name.strip(),
            attestation=registration.attestation.format,
            attested=attested.attested,
            security_level=attested.security_level,
            app_attest_key_id=attested.app_attest.key_id if attested.app_attest else None,
            app_attest_public_key=attested.app_attest.public_key if attested.app_attest else None,
            created_at=datetime.now(timezone.utc),
        )
        quick, strong = binding.kids
        keys = [
            DeviceKey(
                device_id=device.id, role='quick', kid=quick, x=registration.keys.quick.x, y=registration.keys.quick.y
            ),
            DeviceKey(
                device_id=device.id,
                role='strong',
                kid=strong,
                x=registration.keys.strong.x,
                y=registration.keys.strong.y,
            ),
        ]
        return device, keys

    @staticmethod
    def _refused(error: DeviceRefusalError, detail: str, status_code: int) -> DeviceRegistrationRefused:
        return DeviceRegistrationRefused(DeviceRefusal(error=error, detail=detail), status_code=status_code)
