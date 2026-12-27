"""Deactivating a member and bringing them back: one path, whoever asks.

An org admin asks in the portal, for one membership; an identity
provider asks over SCIM, for a person (`active: false`). They are the
same act and used to be two halves of it: the portal set the membership
and the account, SCIM set only the account — so a person their directory
had deprovisioned was refused everywhere and still listed as active on
the Team page, which reads the membership.

Both now go through :class:`MemberStatus`, which sets the membership and
the account together and, on deactivation, stops the person's VM
credentials and API keys and revokes their phones, whose keys would
otherwise still sign their decisions (docs/devices.md). Deactivating the
account withdraws every session the person holds in the same statement
(:meth:`AccountSessionsDB.set_deactivated`); bringing them back re-admits
none of them, and none of their phones: they register a phone again.
"""

from __future__ import annotations

from app.db.sql.account_sessions import AccountSessionsDB
from app.db.sql.team import TeamDB
from app.services.cloud.vm_credentials import VmCredentials
from app.services.devices.administration import OrganisationDevices
from app.services.identity.account_refusals import AccountRefusals
from app.services.identity.api_keys import ApiKeys

ACTIVE = 'active'
DEACTIVATED = 'deactivated'


class MemberStatus:
    def __init__(
        self,
        *,
        team: TeamDB | None = None,
        sessions: AccountSessionsDB | None = None,
        vm_credentials: VmCredentials | None = None,
        devices: OrganisationDevices | None = None,
    ) -> None:
        self._team = team or TeamDB()
        self._sessions = sessions or AccountSessionsDB()
        self._vm_credentials = vm_credentials or VmCredentials()
        self._devices = devices or OrganisationDevices()

    async def set_in_org(self, org_id: str, user_id: str, *, active: bool, by: str) -> str:
        """One membership, as an org admin (`by`) sets it. Answers the status it had."""
        old_status = await self._team.update_status(org_id, user_id=user_id, status=ACTIVE if active else DEACTIVATED)
        await self._account(user_id, active=active, by=by)
        return old_status

    async def set_everywhere(self, user_id: str, *, active: bool, by: str) -> list[str]:
        """Every membership of the person, as their identity provider sets it. Answers the organisations changed.

        Only a membership that is active or deactivated moves: an
        invitation becomes a membership by being claimed, not by a
        directory saying the person is active.
        """
        changed = await self._team.move_status(
            user_id, from_status=DEACTIVATED if active else ACTIVE, to_status=ACTIVE if active else DEACTIVATED
        )
        await self._account(user_id, active=active, by=by)
        return changed

    async def _account(self, user_id: str, *, active: bool, by: str) -> None:
        """The account, which is what actually deprovisions: the membership alone is read by the portal only."""
        with AccountRefusals():
            await self._sessions.set_deactivated(user_id, deactivated=not active)
        if not active:
            await self._vm_credentials.revoke_person(user_id)
            await ApiKeys().revoke_person(user_id)
            await self._devices.revoke_person(user_id, by=by)
