"""An organisation's phones as its admins see them, and revoking them when a person leaves (docs/devices.md).

A lost phone, or a leaver's, could sign until its owner removed it. An
admin now sees the organisation's phones and revokes one, and the paths
that end a person's membership revoke all of theirs: deactivation, by an
admin or by the identity provider over SCIM, and removal from the
organisation. A revoked phone's keys leave the key set services read
(SRV-2), so nothing it signs from then on verifies.

A decision signed before the revocation stays what it was. The service
that took it checked the signature then and keeps the record; nothing
checks it again, and the device row, keys included, is never deleted, so
the record still traces to the phone.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging

from app.api.base_v1.schema.devices import OrganisationDevice, OrganisationDeviceList
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device
from app.db.sql.organizations import OrganizationDB

logger = logging.getLogger(__name__)


class OrganisationDevices:
    def __init__(self, *, devices: DevicesDB | None = None, organizations: OrganizationDB | None = None) -> None:
        self._devices = devices or DevicesDB()
        self._organizations = organizations or OrganizationDB()

    async def listed(
        self, admin: PortalUser, *, user_id: str | None = None, revoked: bool = False
    ) -> OrganisationDeviceList:
        """The admin's organisation's phones, or one person's; the revoked ones too if asked."""
        devices = await self._devices.in_organisation(admin.org_id, user_id=user_id, revoked=revoked)
        return OrganisationDeviceList(devices=[self.record(device) for device in devices])

    async def revoke(self, admin: PortalUser, device_id: str) -> Device | None:
        """The phone the admin revoked, whoever's it is; None when there is no such phone, or it is revoked already."""
        return await self._devices.revoke(
            admin.org_id, user_id=None, device_id=device_id, by=admin.user_id, at=datetime.now(timezone.utc)
        )

    async def revoke_person(self, user_id: str, *, by: str, org_ids: list[str] | None = None) -> list[Device]:
        """A person was deactivated or left: every phone of theirs stops signing now. Answers the phones revoked.

        Every organisation they are a member of, active or not, unless
        `org_ids` names the ones they left.
        """
        at = datetime.now(timezone.utc)
        revoked: list[Device] = []
        for org_id in (
            org_ids if org_ids is not None else await self._organizations.member_org_ids(user_id, active_only=False)
        ):
            revoked += await self._devices.revoke_person(org_id, user_id, by=by, at=at)
        if revoked:
            logger.info('devices: revoked %s of %s, by %s', ', '.join(d.id for d in revoked), user_id, by)
        return revoked

    @staticmethod
    def record(device: Device) -> OrganisationDevice:
        return OrganisationDevice(
            id=device.id,
            user_id=device.user_id,
            platform=device.platform,
            name=device.name,
            created_at=device.created_at,
            attested=device.attested,
            security_level=device.security_level,
            revoked_at=device.revoked_at,
            revoked_by=device.revoked_by,
        )
