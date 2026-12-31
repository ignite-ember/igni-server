"""What the producers of each kind — people, apps, spaces — are now, read a whole set at a time."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from typing import ClassVar

from app.db.sql.models.app_space import SPACE
from app.db.sql.models.org_group import LOCAL
from app.db.sql.models.producer_feed import GROUP_LOCAL_ONLY, PERSON
from app.db.sql.models.producer_volume import ProducerVolumeSize
from app.db.sql.models.registered_client import APP
from app.db.sql.person_spaces import PersonSpacesDB
from app.db.sql.producer_feed import ProducerFeedDB
from app.db.sql.producer_feed_tenant import ProducerFeedTenantDB
from app.db.sql.producer_volumes import ProducerVolumesDB
from app.db.sql.retention import RetentionDB
from app.db.sql.schemas.producer_feed import Census, ProducerKey, ProducerState
from app.db.sql.schemas.tenancy import OrganisationDetached
from app.db.sql.spaces import SpacesDB
from app.db.sql.vm_profiles import VmProfilesDB
from app.services.cloud.producer_profiles import ProducerProfiles
from app.services.cloud.retention_rules import Retention


class KindStates(ABC):
    """The producers of one kind in an organisation."""

    kind: ClassVar[str]

    @abstractmethod
    async def current(self, org_id: str) -> list[str]:
        """Every producer of this kind the organisation has now, active or not."""

    @abstractmethod
    async def of(self, org_id: str, *, ids: list[str], profiles: ProducerProfiles) -> Census:
        """What each of *ids* is now: there (active or not), removed by its owner, or neither."""

    def _key(self, org_id: str, producer_id: str) -> ProducerKey:
        return ProducerKey(org_id=org_id, producer_kind=self.kind, producer_id=producer_id)


class RemovedPeople:
    """How long what a person had in the cloud is kept once they are removed: their own VM, and their spaces."""

    def __init__(self, *, feed: ProducerFeedDB, retention: Retention) -> None:
        self._feed = feed
        self._retention = retention

    async def gone(self, org_id: str, removed: set[str]) -> set[str]:
        """Those of *removed* whose account, or whose organisation, was deleted: nothing of theirs is kept."""
        if not removed:
            return set()
        if not await self._feed.org_exists(org_id):
            return removed
        return removed - await self._feed.accounts_in(sorted(removed))

    async def days(self, org_id: str) -> int:
        return await self._retention.removed_member_days(org_id)


class PeopleStates(KindStates):
    """A member, active or deactivated, is there; anybody else asked about was removed from the org.

    A person deactivated is not removed; their VM is only suspended. A person
    in no group yet gets the Default group's profile, as the VM profile
    endpoint does (it puts them there).

    A member whose group runs igni only on their computers is inactive too,
    with the reason said (`group_local_only`): the gateway wakes no VM for
    them and kicks one that is live. Not removed — their VM's data is kept,
    so moving the group back loses nothing.
    """

    kind = PERSON

    def __init__(
        self,
        *,
        feed: ProducerFeedDB | None = None,
        tenant: ProducerFeedTenantDB | None = None,
        volumes: ProducerVolumesDB | None = None,
        holds: RetentionDB | None = None,
        retention: Retention | None = None,
    ) -> None:
        self._feed = feed or ProducerFeedDB()
        self._tenant = tenant or ProducerFeedTenantDB()
        self._volumes = volumes or ProducerVolumesDB()
        self._holds = holds or RetentionDB()
        self._removed = RemovedPeople(feed=self._feed, retention=retention or Retention())

    async def current(self, org_id: str) -> list[str]:
        return list(await self._feed.members_in(org_id, None))

    async def of(self, org_id: str, *, ids: list[str], profiles: ProducerProfiles) -> Census:
        members = await self._feed.members_in(org_id, ids)
        groups = await self._tenant.groups_of(org_id, list(members))
        grown = await self._volumes.of(org_id, PERSON, list(members))
        # A legal hold stops their VM's erasure after inactivity too (§12.3).
        held_now = await self._holds.held_in(org_id, sorted(members)) if members else set()
        states = []
        for user_id, member in members.items():
            local_only = profiles.mode_of(groups.get(user_id)) == LOCAL
            states.append(
                profiles.state(
                    self._key(org_id, user_id),
                    profile_id=profiles.of_group(groups.get(user_id)),
                    active=member.active and not local_only,
                    inactive_reason=GROUP_LOCAL_ONLY if member.active and local_only else None,
                    incarnation=member.incarnation,
                    grown=grown.get(user_id),
                    legal_hold=user_id in held_now,
                )
            )
        removed = {user_id for user_id in ids if user_id not in members}
        # The organisation keeps a removed member's VM for its retention;
        # an account deleted, or the organisation, goes at once.
        days = await self._removed.days(org_id)
        gone = await self._removed.gone(org_id, removed)
        kept = removed - gone
        return Census(
            states=states,
            removed=removed,
            erase_after_days={user_id: 0 if user_id in gone else days for user_id in ids},
            held=await self._holds.held_in(org_id, sorted(kept)) if kept else set(),
        )


class AppStates(KindStates):
    """An app is there while registered; it is active once the cloud is enabled for it.

    An app an admin put in a group has the group's profile, and is inactive
    (`group_local_only`) while the group runs igni only on people's computers.
    """

    kind = APP

    def __init__(
        self,
        *,
        feed: ProducerFeedDB | None = None,
        tenant: ProducerFeedTenantDB | None = None,
        volumes: ProducerVolumesDB | None = None,
        holds: RetentionDB | None = None,
    ) -> None:
        self._feed = feed or ProducerFeedDB()
        self._tenant = tenant or ProducerFeedTenantDB()
        self._volumes = volumes or ProducerVolumesDB()
        self._holds = holds or RetentionDB()

    async def current(self, org_id: str) -> list[str]:
        return await self._feed.apps_in(org_id, None)

    async def of(self, org_id: str, *, ids: list[str], profiles: ProducerProfiles) -> Census:
        registered = await self._feed.apps_in(org_id, ids)
        held = await self._tenant.apps(org_id, registered)
        app_ids = [app.app_id for app in held]
        cloud = await self._tenant.with_credential(org_id, APP, app_ids)
        grown = await self._volumes.of(org_id, APP, app_ids)
        # A legal hold on an app keeps it from erasure — after inactivity, or once discarded (§18.2).
        on_hold = await self._holds.held_apps(org_id)
        removed = {app_id for app_id in ids if app_id not in app_ids}
        states = []
        for app in held:
            local_only = profiles.app_runs_locally(app)
            states.append(
                profiles.state(
                    self._key(org_id, app.app_id),
                    profile_id=profiles.of_app(app),
                    active=app.app_id in cloud and not local_only,
                    inactive_reason=GROUP_LOCAL_ONLY if app.app_id in cloud and local_only else None,
                    grown=grown.get(app.app_id),
                    legal_hold=app.app_id in on_hold,
                )
            )
        return Census(
            states=states,
            removed=removed,
            held=removed & on_hold,
            held_apps=on_hold,
        )


class SpaceStates(KindStates):
    """An app's space, or a person's further one (§17.6).

    An app's space is there while declared and its app registered; it has
    its app's profile, and its app's group's mode.

    A person's further space is there while it is not deleted and its
    person is a member, active or deactivated: whichever way they were
    removed, their spaces are removed with them and kept as long as their
    own VM is; one deleted while they are a member goes at once. It runs on
    the profile its person picked while their group offers it — the group's
    own, or one the group lists — and on the group's own otherwise. It is
    active while its person is an active member whose group may use the
    cloud (`group_local_only` otherwise), and under a legal hold while they
    are. Its owner is the person. A default space is no producer of this
    kind: its producer is the person.
    """

    kind = SPACE

    def __init__(
        self,
        *,
        feed: ProducerFeedDB | None = None,
        tenant: ProducerFeedTenantDB | None = None,
        spaces: SpacesDB | None = None,
        people: PersonSpacesDB | None = None,
        profiles: VmProfilesDB | None = None,
        volumes: ProducerVolumesDB | None = None,
        holds: RetentionDB | None = None,
        retention: Retention | None = None,
    ) -> None:
        self._feed = feed or ProducerFeedDB()
        self._removed = RemovedPeople(feed=self._feed, retention=retention or Retention())
        self._tenant = tenant or ProducerFeedTenantDB()
        self._spaces = spaces or SpacesDB()
        self._people = people or PersonSpacesDB()
        self._profiles = profiles or VmProfilesDB()
        self._volumes = volumes or ProducerVolumesDB()
        self._holds = holds or RetentionDB()

    async def current(self, org_id: str) -> list[str]:
        try:
            apps = list(await self._spaces.apps_of(org_id, None))
            return apps + [space.id for space in await self._people.further(org_id, None)]
        except OrganisationDetached:
            return []

    async def of_app(self, org_id: str, app_id: str) -> AsyncIterator[list[str]]:
        """Every space of one app, a page at a time."""
        try:
            async for page in self._spaces.of_app(org_id, app_id):
                yield page
        except OrganisationDetached:
            return

    async def of_people(self, org_id: str, user_ids: list[str]) -> list[str]:
        """Every further space of these people."""
        try:
            return await self._people.further_of(org_id, user_ids)
        except OrganisationDetached:
            return []

    async def of(self, org_id: str, *, ids: list[str], profiles: ProducerProfiles) -> Census:
        apps_of = await self._spaces.apps_of(org_id, ids)
        owners = sorted(set(apps_of.values()))
        registered = set(await self._feed.apps_in(org_id, owners))
        held = {app.app_id: app for app in await self._tenant.apps(org_id, sorted(registered))}
        grown = await self._volumes.of(org_id, SPACE, ids)
        # A hold on the app covers its spaces.
        on_hold = await self._holds.held_apps(org_id)
        states = [
            profiles.state(
                self._key(org_id, space_id),
                profile_id=profiles.of_app(held[app_id]),
                active=not profiles.app_runs_locally(held[app_id]),
                inactive_reason=GROUP_LOCAL_ONLY,
                owner=app_id,
                grown=grown.get(space_id),
                legal_hold=app_id in on_hold,
            )
            for space_id, app_id in apps_of.items()
            if app_id in held
        ]
        people_held = {hold.user_id for hold in await self._holds.holds(org_id)}
        states += await self._of_people(org_id, [i for i in ids if i not in apps_of], profiles, grown, people_held)
        there = {state.key.producer_id for state in states}
        removed = {space_id for space_id in ids if space_id not in there}
        return Census(
            states=states,
            removed=removed,
            erase_after_days=await self._kept_for(org_id, removed),
            held_apps=on_hold,
            held_people=people_held,
        )

    async def _kept_for(self, org_id: str, removed: set[str]) -> dict[str, int]:
        """Days each space that went with its person is kept: the retention of a removed member's own VM.

        The feed's own row says whose it was: the space's may be gone. One
        deleted while its person is a member is not among them (at once),
        nor one whose person's account was deleted.
        """
        rows = await self._feed.live(org_id, SPACE, sorted(removed)) if removed else {}
        owner_of = {space_id: row.owner_user_id for space_id, row in rows.items() if row.owner_user_id is not None}
        if not owner_of:
            return {}
        owners = set(owner_of.values())
        left = owners - set(await self._feed.members_in(org_id, sorted(owners)))
        kept = left - await self._removed.gone(org_id, left)
        if not kept:
            return {}
        days = await self._removed.days(org_id)
        return {space_id: days for space_id, owner in owner_of.items() if owner in kept}

    async def _of_people(
        self,
        org_id: str,
        ids: list[str],
        profiles: ProducerProfiles,
        grown: dict[str, ProducerVolumeSize],
        people_held: set[str],
    ) -> list[ProducerState]:
        """People's further spaces among *ids*, each on its own profile while its person's group offers it."""
        rows = await self._people.further(org_id, ids) if ids else []
        if not rows:
            return []
        owners = sorted({row.owner_user_id or '' for row in rows})
        members = await self._feed.members_in(org_id, owners)
        groups = await self._tenant.groups_of(org_id, list(members))
        listed = await self._profiles.space_profiles(org_id, sorted({g for g in groups.values() if g}))
        states = []
        for row in rows:
            owner = row.owner_user_id or ''
            member, group = members.get(owner), groups.get(owner)
            if member is None:
                # Removed from the organisation: removed with them.
                continue
            own = profiles.own_of_group(group)
            offered = row.vm_profile_id is not None and (
                row.vm_profile_id == own or row.vm_profile_id in listed.get(group or '', [])
            )
            local_only = profiles.mode_of(group) == LOCAL
            states.append(
                profiles.state(
                    self._key(org_id, row.id),
                    profile_id=row.vm_profile_id if offered else own,
                    active=member.active and not local_only,
                    inactive_reason=GROUP_LOCAL_ONLY if member.active and local_only else None,
                    owner_user_id=owner,
                    grown=grown.get(row.id),
                    legal_hold=owner in people_held,
                )
            )
        return states
