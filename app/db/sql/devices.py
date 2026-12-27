"""Phones people registered from igni mobile, and their signing keys, in the organisation's own database."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.db.sql.models.device import Device, DeviceKey
from app.db.sql.tenancy import TenantData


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

    async def revoke(self, org_id: str, *, user_id: str | None, device_id: str, by: str, at: datetime) -> Device | None:
        """Revoke an active device; None when there is no such device, or it is revoked already.

        `user_id` is whose it must be, as a person revokes their own; None
        for whoever's it is, as an organisation's admin revokes one.
        """
        query = (
            update(Device)
            .where(Device.id == device_id, Device.revoked_at.is_(None))
            .values(revoked_at=at, revoked_by=by)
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
            .values(revoked_at=at, revoked_by=by)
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
