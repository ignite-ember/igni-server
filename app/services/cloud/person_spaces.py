"""A person's own spaces: several cloud machines, each on a VM profile their group offers (§17.6).

Their **default space** is the VM they always had — producer `person:<id>`,
its volume and chats — on their group's own profile, which it cannot leave;
it is never deleted. Each **further space** is `space:<id>`, on a profile
they pick: their group's own, or one the group lists (`org_group_vm_profiles`,
§12.9). The group's `max_spaces` counts the default one.

A profile the group stops offering takes no new space; a space already on
it runs on the group's own from its next start, and says why
(`profile_note`). So does one whose profile was deleted.

Refusals are the typed errors of `person_space_errors`.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.api.base_v1.schema.person_spaces import (
    MyVmProfiles,
    NewSpace,
    PersonSpace,
    SpaceChange,
    SpaceGroup,
    SpaceProfile,
    SpaceProfileRef,
)
from app.db.sql.models.app_space import AppSpace, SPACE
from app.db.sql.models.org_group import LOCAL
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.person_spaces import PersonSpaceLimitReached, PersonSpaceNameTaken, PersonSpacesDB
from app.db.sql.schemas.group import GroupSummary
from app.db.sql.vm_profiles import VmProfilesDB
from app.security.producer import ProducerCaller
from app.services.auth.jwt_service import PERSON
from app.services.cloud.person_space_errors import (
    DefaultSpaceKept,
    DefaultSpaceProfile,
    ProfileNotOffered,
    SpaceLimitReached,
    SpaceNameTaken,
    SpaceNotFound,
    SpacesNotInCloud,
)
from app.services.cloud.spaces import Spaces
from app.services.cloud.vm_caps import VmCaps
from app.services.cloud.vm_profiles import VmProfiles
from app.services.portal.default_group import DefaultGroup


@dataclass(frozen=True)
class SpaceAllowance:
    """What a person's group lets them have: its own profile, the ones it lists, and how many spaces."""

    group: GroupSummary | None
    own: VmProfile
    listed: list[VmProfile]
    max_spaces: int

    @property
    def offered(self) -> list[VmProfile]:
        """The group's own first, then the ones it lists."""
        return [self.own, *(p for p in self.listed if p.id != self.own.id)]

    def offers(self, profile_id: str) -> bool:
        return any(p.id == profile_id for p in self.offered)

    @property
    def local_only(self) -> bool:
        return self.group is not None and self.group.mode == LOCAL


class PersonSpaces:
    def __init__(
        self,
        *,
        db: PersonSpacesDB | None = None,
        profiles: VmProfiles | None = None,
        profiles_db: VmProfilesDB | None = None,
        default_group: DefaultGroup | None = None,
        caps: VmCaps | None = None,
        spaces: Spaces | None = None,
    ) -> None:
        self._db = db or PersonSpacesDB()
        self._profiles = profiles or VmProfiles()
        self._profiles_db = profiles_db or VmProfilesDB()
        self._default_group = default_group or DefaultGroup()
        self._caps = caps or VmCaps()
        self._spaces = spaces or Spaces()

    async def allowance(self, org_id: str, user_id: str) -> SpaceAllowance:
        """The person's group's spaces settings; one space on the organisation's default for somebody in none."""
        group = await self._default_group.ensure_for_user(user_id, org_id)
        found = await self._profiles_db.group_spaces(org_id, group.id) if group is not None else None
        own_id, max_spaces, listed = found if found is not None else (None, 1, [])
        own = await self._profiles_db.get(org_id, own_id) if own_id is not None else None
        return SpaceAllowance(
            group=group,
            own=own or await self._profiles.default(org_id),
            listed=listed,
            max_spaces=max_spaces,
        )

    async def listed(self, org_id: str, user_id: str) -> list[PersonSpace]:
        """The person's spaces, their default one first."""
        allowance = await self.allowance(org_id, user_id)
        rows = await self._db.listed(org_id, user_id)
        named = await self._names(org_id, allowance, rows)
        return [self.view(row, allowance, named) for row in rows]

    async def vm_profiles(self, caller: ProducerCaller) -> MyVmProfiles:
        """What the new-space form offers the person, and how many spaces they keep against their limit."""
        org_id = caller.org_id or ''
        allowance = await self.allowance(org_id, caller.id)
        caps = await self._caps.get()
        offered = []
        for profile in allowance.offered:
            effective = VmCaps.clamped(VmProfiles.settings_of(profile), caps)
            offered.append(
                SpaceProfile(
                    id=profile.id,
                    name=profile.name,
                    is_group_profile=profile.id == allowance.own.id,
                    memory_mib=effective.memory_mib,
                    vcpus=effective.vcpus,
                    volume_max_gib=effective.volume_max_gib,
                    docker=effective.docker,
                    terminal=effective.terminal,
                    files=effective.files,
                    internet=effective.internet,
                )
            )
        group = allowance.group
        return MyVmProfiles(
            group=SpaceGroup(id=group.id, name=group.name) if group is not None else None,
            max_spaces=allowance.max_spaces,
            spaces=await self._db.count(org_id, caller.id),
            profiles=offered,
        )

    async def create(self, caller: ProducerCaller, body: NewSpace) -> PersonSpace:
        """A further space on a profile the group offers, within its limit."""
        org_id = caller.org_id or ''
        allowance = await self.allowance(org_id, caller.id)
        if allowance.local_only:
            raise SpacesNotInCloud()
        if not allowance.offers(body.profile_id):
            raise ProfileNotOffered()
        try:
            row = await self._db.create(
                org_id, caller.id, name=body.name, profile_id=body.profile_id, max_spaces=allowance.max_spaces
            )
        except PersonSpaceLimitReached as exc:
            raise SpaceLimitReached(allowance.max_spaces) from exc
        except PersonSpaceNameTaken as exc:
            raise SpaceNameTaken(body.name) from exc
        return self.view(row, allowance, await self._names(org_id, allowance, [row]))

    async def change(self, caller: ProducerCaller, space_id: str, body: SpaceChange) -> tuple[PersonSpace, PersonSpace]:
        """Rename one of the person's spaces, repick its profile, or both. The space before, and after."""
        org_id = caller.org_id or ''
        allowance = await self.allowance(org_id, caller.id)
        before = await self._own(org_id, caller.id, space_id)
        was = self.view(before, allowance, await self._names(org_id, allowance, [before]))
        profile_id = body.profile_id
        if profile_id is not None:
            if before.is_default:
                if profile_id != allowance.own.id:
                    raise DefaultSpaceProfile(allowance.own.name)
                profile_id = None
            elif not allowance.offers(profile_id):
                raise ProfileNotOffered()
        try:
            row = await self._db.change(org_id, caller.id, space_id, name=body.name, profile_id=profile_id)
        except PersonSpaceNameTaken as exc:
            raise SpaceNameTaken(body.name or '') from exc
        if row is None:
            raise SpaceNotFound()
        return was, self.view(row, allowance, await self._names(org_id, allowance, [row]))

    async def delete(self, caller: ProducerCaller, space_id: str) -> PersonSpace:
        """One of the person's further spaces goes: its credentials stop, its events are dropped, its VM is erased."""
        org_id = caller.org_id or ''
        row = await self._own(org_id, caller.id, space_id)
        if row.is_default:
            raise DefaultSpaceKept()
        allowance = await self.allowance(org_id, caller.id)
        gone = self.view(row, allowance, await self._names(org_id, allowance, [row]))
        await self._spaces.forget(org_id, [row.id])
        return gone

    async def forget_person(self, org_id: str, user_id: str) -> None:
        """The person is erased or gone from the organisation: every space of theirs goes, as a deleted one does."""
        space_ids = await self._db.of_person(org_id, user_id)
        if space_ids:
            await self._spaces.forget(org_id, space_ids)

    async def _own(self, org_id: str, user_id: str, space_id: str) -> AppSpace:
        found = await self._db.get(org_id, user_id, space_id)
        if found is None:
            raise SpaceNotFound()
        return found

    async def _names(self, org_id: str, allowance: SpaceAllowance, rows: list[AppSpace]) -> dict[str, VmProfile]:
        """Each profile these spaces are on or picked, by id: the offered ones, and any other picked."""
        named = {p.id: p for p in allowance.offered}
        for row in rows:
            if row.vm_profile_id is not None and row.vm_profile_id not in named:
                found = await self._profiles_db.get(org_id, row.vm_profile_id)
                if found is not None:
                    named[found.id] = found
        return named

    @staticmethod
    def view(row: AppSpace, allowance: SpaceAllowance, named: dict[str, VmProfile]) -> PersonSpace:
        """The space as the person sees it: on its picked profile while the group offers it, else on the group's own."""
        runs_on, note = allowance.own, None
        if not row.is_default:
            picked = named.get(row.vm_profile_id) if row.vm_profile_id is not None else None
            if picked is None:
                note = f'The profile this space was on was deleted, so it runs on {allowance.own.name}.'
            elif allowance.offers(picked.id):
                runs_on = picked
            else:
                note = (
                    f'{picked.name} is no longer offered to your group, '
                    f'so this space runs on {allowance.own.name} from its next start.'
                )
        owner = row.owner_user_id or ''
        return PersonSpace(
            id=row.id,
            name=row.name or '',
            is_default=row.is_default,
            producer=f'{PERSON}:{owner}' if row.is_default else f'{SPACE}:{row.id}',
            profile=SpaceProfileRef(id=runs_on.id, name=runs_on.name),
            profile_note=note,
            created_at=row.created_at,
            last_used_at=row.last_used_at,
        )
