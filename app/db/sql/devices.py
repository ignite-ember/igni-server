"""Phones people registered from igni mobile, and their signing keys, in the organisation's own database."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
import logging

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.api.base_v1.schema.devices import DevicePushToken
from app.db.sql.models.device import Device, DeviceKey
from app.db.sql.tenancy import TenantData
from app.services.secrets import decrypt_secret_async, encrypt_secret_async, SecretDecryptError

logger = logging.getLogger(__name__)

#: A revoked phone is pushed nothing, so its push token is not kept either.
_NO_PUSH_TOKEN = {'push_provider': None, 'push_token': None, 'push_environment': None, 'push_token_at': None}


@dataclass(frozen=True)
class PushTarget:
    """Where igni's push relay reaches one phone, its token opened."""

    device_id: str
    provider: str
    token: str
    environment: str | None


async def _opened(sealed: str | None, device_id: str) -> str | None:
    """A stored push token, opened; None when there is none or it will not open.

    One that will not open (written under a key since removed) reaches
    nothing; the phone gives its token again the next time igni runs.
    """
    if not sealed:
        return None
    try:
        return await decrypt_secret_async(sealed)
    except SecretDecryptError:
        logger.warning('The push token of phone %s will not open; it is not pushed until it gives one again', device_id)
        return None


class DevicesDB(TenantData):
    async def add(self, org_id: str, device: Device, keys: list[DeviceKey]) -> bool:
        """Keep the device and its keys; False when one of the keys is registered already."""
        try:
            async with self.session_scope(org_id) as session:
                session.add(device)
                await session.flush()
                session.add_all(keys)
                await session.flush()
        except IntegrityError:
            return False
        return True

    async def active(self, org_id: str, user_id: str) -> list[Device]:
        """The person's devices that are not revoked, oldest first."""
        query = (
            select(Device)
            .where(Device.user_id == user_id, Device.revoked_at.is_(None))
            .order_by(Device.created_at, Device.id)
        )
        async with self.session_scope(org_id) as session:
            return list((await session.execute(query)).scalars().all())

    async def count_active(self, org_id: str, user_id: str) -> int:
        query = select(func.count()).select_from(Device).where(Device.user_id == user_id, Device.revoked_at.is_(None))
        async with self.session_scope(org_id) as session:
            return int((await session.execute(query)).scalar_one())

    async def get(self, org_id: str, device_id: str) -> Device | None:
        async with self.session_scope(org_id) as session:
            return await session.get(Device, device_id)

    async def in_organisation(self, org_id: str, *, user_id: str | None = None, revoked: bool = False) -> list[Device]:
        """The organisation's devices, or one person's, oldest first: the active ones, and the revoked too if asked."""
        query = select(Device).order_by(Device.created_at, Device.id)
        if user_id is not None:
            query = query.where(Device.user_id == user_id)
        if not revoked:
            query = query.where(Device.revoked_at.is_(None))
        async with self.session_scope(org_id) as session:
            return list((await session.execute(query)).scalars().all())

    async def give_push_token(
        self, org_id: str, *, user_id: str, device_id: str, push: DevicePushToken, at: datetime
    ) -> bool | None:
        """Keep where the push relay reaches the person's active phone.

        None when the person has no such active phone; otherwise whether the
        token is new or changed, rather than the one the phone sent before.
        The token is stored sealed, sealed before the row is locked.
        """
        sealed = await encrypt_secret_async(push.token)
        query = (
            select(Device)
            .where(Device.id == device_id, Device.user_id == user_id, Device.revoked_at.is_(None))
            .with_for_update()
        )
        async with self.session_scope(org_id) as session:
            device = (await session.execute(query)).scalar_one_or_none()
            if device is None:
                return None
            environment = push.environment if push.provider == 'apns' else None
            before = (device.push_provider, await _opened(device.push_token, device.id), device.push_environment)
            changed = before != (push.provider, push.token, environment)
            device.push_provider, device.push_environment = push.provider, environment
            device.push_token = sealed
            device.push_token_at = at
            return changed

    async def push_targets(self, org_id: str, user_ids: Iterable[str]) -> list[PushTarget]:
        """Where to reach the people's active phones that gave a push token, oldest first."""
        people = sorted(set(user_ids))
        if not people:
            return []
        query = (
            select(Device)
            .where(Device.user_id.in_(people), Device.revoked_at.is_(None), Device.push_token.is_not(None))
            .order_by(Device.created_at, Device.id)
        )
        async with self.session_scope(org_id) as session:
            phones = list((await session.execute(query)).scalars().all())
        targets = []
        for phone in phones:
            token = await _opened(phone.push_token, phone.id)
            if token is not None and phone.push_provider:
                targets.append(PushTarget(phone.id, phone.push_provider, token, phone.push_environment))
        return targets

    async def drop_push_token(self, org_id: str, *, device_id: str, token: str) -> bool:
        """Forget a token the push relay says is gone; one the phone has replaced since is kept.

        Sealed tokens differ each time one is sealed, so the stored one is
        opened and compared rather than matched in the query.
        """
        query = select(Device).where(Device.id == device_id).with_for_update()
        async with self.session_scope(org_id) as session:
            device = (await session.execute(query)).scalar_one_or_none()
            if device is None or await _opened(device.push_token, device.id) != token:
                return False
            for column, value in _NO_PUSH_TOKEN.items():
                setattr(device, column, value)
            return True

    async def revoke(self, org_id: str, *, user_id: str | None, device_id: str, by: str, at: datetime) -> Device | None:
        """Revoke an active device; None when there is no such device, or it is revoked already.

        `user_id` is whose it must be, as a person revokes their own; None
        for whoever's it is, as an organisation's admin revokes one.
        """
        query = (
            update(Device)
            .where(Device.id == device_id, Device.revoked_at.is_(None))
            .values(revoked_at=at, revoked_by=by, **_NO_PUSH_TOKEN)
            .returning(Device)
        )
        if user_id is not None:
            query = query.where(Device.user_id == user_id)
        async with self.session_scope(org_id) as session:
            return (await session.execute(query)).scalar_one_or_none()

    async def revoke_person(self, org_id: str, user_id: str, *, by: str, at: datetime) -> list[Device]:
        """Revoke every active device of the person: the ones revoked now."""
        query = (
            update(Device)
            .where(Device.user_id == user_id, Device.revoked_at.is_(None))
            .values(revoked_at=at, revoked_by=by, **_NO_PUSH_TOKEN)
            .returning(Device)
        )
        async with self.session_scope(org_id) as session:
            return list((await session.execute(query)).scalars().all())

    async def active_keys(self, org_id: str, user_id: str) -> list[DeviceKey]:
        """The keys of the person's active devices: the only keys a signed decision verifies against."""
        query = (
            select(DeviceKey)
            .join(Device, Device.id == DeviceKey.device_id)
            .where(Device.user_id == user_id, Device.revoked_at.is_(None))
            .order_by(Device.created_at, DeviceKey.device_id, DeviceKey.role)
        )
        async with self.session_scope(org_id) as session:
            return list((await session.execute(query)).scalars().all())
