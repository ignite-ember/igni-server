"""VM profiles: what each producer's microVM gets.

An org admin defines named profiles — memory (the most a VM may have,
and what it normally has), vCPUs, how long idle before a pause (or never),
how long an app's unwoken VM is kept before it is erased, and the
packages built into the profile's read-only layer — and assigns one to
each group and each app. A person gets their one group's, and an app in a
group the group's; a group or app with none gets the organisation's
default profile. A super admin sets
the platform's caps (`VmCaps`), which every profile must fit, and may
define and assign profiles in any organisation
(`docs/service-identity.md` §12).

Refusals are the typed errors of `vm_profile_errors`;
`VmProfileRefusals` turns them into HTTP answers.
"""

from __future__ import annotations

import uuid

from app.api.base_v1.schema.effective_vm_profile import EffectiveVmProfile, VmPackages
from app.api.base_v1.schema.egress_host import EgressHost
from app.api.base_v1.schema.vm_profile_saved import VmProfileSaved
from app.api.base_v1.schema.vm_profiles import (
    AppAssignment,
    DEFAULT_PAUSE_MAX_S,
    GroupAssignment,
    GroupSpaceProfiles,
    GroupSpaceProfilesBody,
    PlatformVmCapsBody,
    ProducerVmProfile,
    VmProfileResponse,
    VmProfileSettings,
    VmProfilesOverview,
)
from app.api.base_v1.schema.workspace_access import WorkspaceAccess
from app.db.sql.apps import AppsDB
from app.db.sql.groups import GroupsDB
from app.db.sql.models.app_space import SPACE
from app.db.sql.models.registered_client import APP
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.models.vm_profile_build import VmProfileBuild
from app.db.sql.person_spaces import PersonSpacesDB
from app.db.sql.registered_clients import RegisteredClientDB
from app.db.sql.spaces import SpacesDB
from app.db.sql.team import TeamDB
from app.db.sql.vm_profiles import VmProfileNameTaken, VmProfilesDB
from app.security.producer import ProducerRef
from app.services.cloud.capacity_revision import CapacityRevision
from app.services.cloud.layer_builds import LayerBuilds
from app.services.cloud.privileged_paths import PrivilegedPaths
from app.services.cloud.profile_assignment import ProfileAssignment
from app.services.cloud.vm_caps import VmCaps
from app.services.cloud.vm_defaults import VmDefaults
from app.services.cloud.vm_profile_errors import (
    AppNotFound,
    AppNotInOrg,
    BuildPathsNotAwaiting,
    DefaultProfileKept,
    GroupNotFound,
    LayerNotFailed,
    MemberNotInOrg,
    PrivilegedPathsSuperAdminOnly,
    ProfileBeyondCaps,
    ProfileNameTaken,
    ProfileNotFound,
    SpaceNotInOrg,
)
from app.services.cloud.vm_profile_versions import ProfileVersion
from app.services.cloud.vm_quotas import VmQuotas
from app.services.cloud.volume_sizes import VolumeSizes
from app.services.portal.group_extensions import GroupExtensions


class VmProfiles:
    """One organisation's profiles, their assignment, and the profile a producer gets."""

    def __init__(
        self,
        *,
        db: VmProfilesDB | None = None,
        caps: VmCaps | None = None,
        quotas: VmQuotas | None = None,
        clients: RegisteredClientDB | None = None,
        spaces: SpacesDB | None = None,
        team: TeamDB | None = None,
        groups: GroupExtensions | None = None,
        apps: AppsDB | None = None,
        builds: LayerBuilds | None = None,
        group_rows: GroupsDB | None = None,
        capacity: CapacityRevision | None = None,
    ) -> None:
        self._db = db or VmProfilesDB()
        self._caps = caps or VmCaps()
        self._quotas = quotas or VmQuotas()
        self._clients = clients or RegisteredClientDB()
        self._spaces = spaces or SpacesDB()
        self._person_spaces = PersonSpacesDB()
        self._team = team or TeamDB()
        self._groups = groups or GroupExtensions()
        self._apps = apps or AppsDB()
        self._builds = builds or LayerBuilds()
        self._group_rows = group_rows or GroupsDB()
        self._capacity = capacity or CapacityRevision()

    @staticmethod
    def settings_of(profile: VmProfile) -> VmProfileSettings:
        return VmProfileSettings(
            name=profile.name,
            memory_mib=profile.memory_mib,
            normal_memory_mib=profile.normal_memory_mib,
            vcpus=profile.vcpus,
            idle_before_pause_s=profile.idle_before_pause_s,
            expected_memory_mib=profile.expected_memory_mib,
            packages=VmPackages.model_validate(profile.packages or {}),
            setup_script=profile.setup_script,
            volume_gib=profile.volume_gib,
            volume_max_gib=profile.volume_max_gib,
            erase_after_idle_days=profile.erase_after_idle_days,
            internet=profile.internet,
            pause_max_s=profile.pause_max_s,
            privileged_paths=list(profile.privileged_paths or []),
            egress_hosts=[EgressHost.model_validate(entry) for entry in profile.egress_hosts or []],
            docker=bool(profile.docker),
            terminal=bool(profile.terminal),
            files=bool(profile.files),
        )

    @staticmethod
    def _row(settings: VmProfileSettings, **extra: object) -> VmProfile:
        """A profile row holding *settings*, not yet stored."""
        return VmProfile(
            **settings.model_dump(exclude={'packages', 'privileged_paths', 'egress_hosts'}),
            packages=settings.packages.model_dump(),
            privileged_paths=list(settings.privileged_paths or []),
            egress_hosts=[entry.model_dump() for entry in settings.egress_hosts],
            **extra,
        )

    @staticmethod
    def _privileged(settings: VmProfileSettings, before: list[str], *, may_grant: bool) -> VmProfileSettings:
        """*settings* with the privileged paths to store: null keeps *before*; only *may_grant* adds one."""
        if settings.privileged_paths is None:
            return settings.model_copy(update={'privileged_paths': before})
        paths = PrivilegedPaths.checked(settings.privileged_paths)
        if not may_grant and not set(paths) <= set(before):
            raise PrivilegedPathsSuperAdminOnly()
        return settings.model_copy(update={'privileged_paths': paths})

    @staticmethod
    def served(profile: VmProfile, effective: VmProfileSettings) -> EffectiveVmProfile:
        """What a VM gets from *profile*, given its values as served (*effective*, clamped to the caps)."""
        return EffectiveVmProfile(
            profile_id=profile.id,
            profile_name=profile.name,
            memory_mib=effective.memory_mib,
            normal_memory_mib=effective.normal_memory_mib,
            expected_memory_mib=effective.expected_memory_mib,
            vcpus=effective.vcpus,
            idle_before_pause_s=effective.idle_before_pause_s,
            packages=effective.packages,
            setup_script=effective.setup_script,
            volume_max_gib=effective.volume_max_gib,
            erase_after_idle_days=effective.erase_after_idle_days,
            internet=effective.internet,
            pause_max_s=DEFAULT_PAUSE_MAX_S if effective.pause_max_s is None else effective.pause_max_s,
            privileged_paths=list(effective.privileged_paths or []),
            egress_hosts=list(effective.egress_hosts),
        )

    def response(
        self, profile: VmProfile, caps: PlatformVmCapsBody, build: VmProfileBuild | None = None
    ) -> VmProfileResponse:
        settings = self.settings_of(profile)
        effective = VmCaps.clamped(settings, caps)
        return VmProfileResponse(
            **settings.model_dump(),
            id=profile.id,
            is_default=profile.is_default,
            version=ProfileVersion.of(profile.id, effective),
            packages_version=ProfileVersion.packages(effective),
            within_caps=VmCaps.refusal(settings, caps) is None,
            created_at=profile.created_at,
            updated_at=profile.updated_at,
            last_build=LayerBuilds.last(build, list(profile.privileged_paths or [])) if build else None,
            layer_rebuild_at=profile.layer_rebuild_at,
        )

    async def default(self, org_id: str) -> VmProfile:
        return await self._db.default(org_id, self._row(VmDefaults.standard(), id=str(uuid.uuid4())))

    async def _profile(self, org_id: str, profile_id: str) -> VmProfile:
        found = await self._db.get(org_id, profile_id)
        if found is None:
            raise ProfileNotFound()
        return found

    async def _fits(self, settings: VmProfileSettings) -> None:
        reason = VmCaps.refusal(settings, await self._caps.get())
        if reason is not None:
            raise ProfileBeyondCaps(reason)

    async def overview(self, org_id: str) -> VmProfilesOverview:
        default = await self.default(org_id)
        caps = await self._caps.get()
        clients = {client.client_id: client.name for client in await self._clients.apps_of(org_id)}
        builds = {build.profile_id: build for build in await self._builds.of_org(org_id)}
        groups = await self._db.groups(org_id)
        tallies = await self._group_rows.tallies(org_id, group_ids=[group.id for group in groups])
        listed = await self._db.space_profiles(org_id)
        return VmProfilesOverview(
            org_id=org_id,
            caps=caps,
            quota=await self._quotas.get(org_id),
            default_profile_id=default.id,
            profiles=[self.response(profile, caps, builds.get(profile.id)) for profile in await self._db.all(org_id)],
            groups=[
                GroupAssignment(
                    id=group.id,
                    name=group.name,
                    vm_profile_id=group.vm_profile_id,
                    member_count=tallies[group.id].member_count,
                    space_profile_ids=listed.get(group.id, []),
                    max_spaces=group.max_spaces,
                )
                for group in groups
            ],
            apps=[
                AppAssignment(
                    id=app.app_id,
                    name=clients.get(app.app_id, app.app_id),
                    vm_profile_id=app.vm_profile_id,
                    group_id=app.group_id,
                )
                for app in await self._db.apps(org_id)
            ],
        )

    async def one(self, org_id: str, profile_id: str) -> VmProfileResponse:
        """One profile, as the overview lists it, with its last build."""
        profile = await self._profile(org_id, profile_id)
        build = await self._builds.of_profile(org_id, profile_id)
        return self.response(profile, await self._caps.get(), build)

    async def create(
        self, org_id: str, settings: VmProfileSettings, *, by_user_id: str, may_grant: bool = False
    ) -> VmProfileSaved:
        """A new profile; only *may_grant* (a super admin) lists privileged paths on it."""
        settings = self._privileged(settings, [], may_grant=may_grant)
        await self._fits(settings)
        await self.default(org_id)
        try:
            profile = await self._db.add(
                org_id, self._row(settings, created_by_user_id=by_user_id, updated_by_user_id=by_user_id)
            )
        except VmProfileNameTaken as exc:
            raise ProfileNameTaken(settings.name) from exc
        return VmProfileSaved(profile=self.response(profile, await self._caps.get()))

    async def replace(
        self, org_id: str, profile_id: str, settings: VmProfileSettings, *, by_user_id: str, may_grant: bool = False
    ) -> VmProfileSaved:
        """Every setting of the profile; only *may_grant* (a super admin) adds a privileged path."""
        before = list((await self._profile(org_id, profile_id)).privileged_paths or [])
        settings = self._privileged(settings, before, may_grant=may_grant)
        await self._fits(settings)
        try:
            profile = await self._db.replace(org_id, self._row(settings, id=profile_id, updated_by_user_id=by_user_id))
        except VmProfileNameTaken as exc:
            raise ProfileNameTaken(settings.name) from exc
        build = await self._builds.of_profile(org_id, profile_id)
        if build is not None and build.state == 'failed':
            # saved again after its build failed: Fleet builds it again, even with the same content
            profile = await self._requested_rebuild(org_id, profile_id)
        return VmProfileSaved(
            profile=self.response(profile, await self._caps.get(), build), privileged_paths_before=before
        )

    async def _requested_rebuild(self, org_id: str, profile_id: str) -> VmProfile:
        stored = await self._db.request_layer_rebuild(org_id, profile_id)
        if stored is None:
            raise ProfileNotFound()
        return stored

    async def rebuild_layer(self, org_id: str, profile_id: str) -> VmProfileResponse:
        """Ask Fleet to build the profile's failed layer again (the feed carries the request)."""
        await self._profile(org_id, profile_id)
        build = await self._builds.of_profile(org_id, profile_id)
        if build is None or build.state != 'failed':
            raise LayerNotFailed()
        profile = await self._requested_rebuild(org_id, profile_id)
        return self.response(profile, await self._caps.get(), build)

    async def approve_build_paths(
        self, org_id: str, profile_id: str, paths: list[str], *, by_user_id: str
    ) -> VmProfileSaved:
        """Add exactly the paths the profile's last build is waiting for; a super admin's call."""
        profile = await self._profile(org_id, profile_id)
        before = list(profile.privileged_paths or [])
        build = await self._builds.of_profile(org_id, profile_id)
        waiting = {entry.path for entry in LayerBuilds.awaiting(build, before)} if build else set()
        if not waiting or set(paths) != waiting:
            raise BuildPathsNotAwaiting()
        stored = await self._db.set_privileged_paths(
            org_id, profile_id, PrivilegedPaths.checked(before + paths), by_user_id=by_user_id
        )
        return VmProfileSaved(
            profile=self.response(stored, await self._caps.get(), build), privileged_paths_before=before
        )

    async def delete(self, org_id: str, profile_id: str) -> None:
        profile = await self._profile(org_id, profile_id)
        if profile.is_default:
            raise DefaultProfileKept()
        await self._db.remove(org_id, profile_id)
        if profile.max_running is not None:
            await self._capacity.bump()

    async def _assignable(self, org_id: str, profile_id: str | None) -> None:
        if profile_id is not None:
            await self._profile(org_id, profile_id)

    async def assign_group(self, org_id: str, group_id: str, profile_id: str | None) -> None:
        await self._assignable(org_id, profile_id)
        if not await self._db.assign_group(org_id, group_id, profile_id):
            raise GroupNotFound()

    async def set_space_profiles(self, org_id: str, group_id: str, body: GroupSpaceProfilesBody) -> GroupSpaceProfiles:
        """The profiles a group's people may pick for a further space, and how many spaces each may keep (§12.9).

        Both whole: a profile left out is taken off the list, and takes no new space.
        """
        for profile_id in body.profile_ids:
            await self._profile(org_id, profile_id)
        group = await self._db.set_space_profiles(org_id, group_id, body.profile_ids, max_spaces=body.max_spaces)
        if group is None:
            raise GroupNotFound()
        return GroupSpaceProfiles(
            group_id=group_id,
            vm_profile_id=group.vm_profile_id,
            space_profile_ids=(await self._db.space_profiles(org_id, [group_id])).get(group_id, []),
            max_spaces=group.max_spaces,
        )

    async def assign_app(self, org_id: str, app_id: str, profile_id: str | None) -> None:
        await self._assignable(org_id, profile_id)
        if not await self._db.assign_app(org_id, app_id, profile_id):
            raise AppNotFound()

    async def assigned(self, org_id: str, producer: ProducerRef) -> str | None:
        """The profile id assigned to the producer's group, or the app's group or else the app; None for the default.

        Raises `ProducerNotInOrg` for no such producer.
        """
        return (await self._assignment(org_id, producer)).profile_id

    async def _assignment(self, org_id: str, producer: ProducerRef) -> ProfileAssignment:
        if producer.kind == SPACE:
            # A space's VM gets its app's profile; a person's further space the one it runs on.
            space = await self._spaces.get(org_id, producer.id)
            if space is None:
                return await self._person_space(org_id, producer.id)
            producer = ProducerRef(kind=APP, id=space.owning_app_id)
        if producer.kind == APP:
            app = await self._apps.get(org_id, producer.id)
            if app is None:
                raise AppNotInOrg()
            # An app an admin put in a group gets the group's profile in place of its own.
            if app.group_id:
                return ProfileAssignment(profile_id=await self._db.of_group(org_id, app.group_id), to='group')
            return ProfileAssignment(profile_id=app.vm_profile_id, to='app')
        if await self._team.get_active_member(org_id, producer.id) is None:
            raise MemberNotInOrg()
        group = await self._groups.group_of(producer.id, org_id)
        return ProfileAssignment(profile_id=await self._db.of_group(org_id, group) if group else None, to='group')

    async def _person_space(self, org_id: str, space_id: str) -> ProfileAssignment:
        """A person's further space: the profile picked while their group offers it, else the group's own (§17.6)."""
        space = await self._person_spaces.by_id(org_id, space_id)
        if space is None or space.is_default or space.owner_user_id is None:
            raise SpaceNotInOrg()
        if await self._team.get_active_member(org_id, space.owner_user_id) is None:
            raise SpaceNotInOrg()
        group = await self._groups.group_of(space.owner_user_id, org_id)
        own = await self._db.of_group(org_id, group) if group else None
        picked = space.vm_profile_id
        listed = (await self._db.space_profiles(org_id, [group])).get(group, []) if group else []
        offered = picked is not None and (picked == (own or (await self.default(org_id)).id) or picked in listed)
        return ProfileAssignment(profile_id=picked if offered else own, to='space')

    async def access(self, org_id: str, producer: ProducerRef) -> WorkspaceAccess:
        """What the people using the producer's workspace may open in it. Raises `ProducerNotInOrg`."""
        assignment = await self._assignment(org_id, producer)
        assigned = await self._db.get(org_id, assignment.profile_id) if assignment.profile_id else None
        return self._access(producer.kind, assigned or await self.default(org_id), assignment)

    @staticmethod
    def _access(kind: str, profile: VmProfile, assignment: ProfileAssignment) -> WorkspaceAccess:
        """*profile*'s two values; the terminal in an app's workspace needs the profile assigned to the app itself."""
        may_open = (
            kind not in (APP, SPACE)
            # A person's own further space is theirs, as their default one is.
            or assignment.to == 'space'
            or (assignment.to == 'app' and assignment.profile_id == profile.id)
        )
        return WorkspaceAccess(terminal=bool(profile.terminal) and may_open, files=bool(profile.files))

    async def for_producer(self, org_id: str, producer: ProducerRef) -> ProducerVmProfile:
        """What the producer's VM gets: their group's (a person), its group's or its own (an app), else the default."""
        assignment = await self._assignment(org_id, producer)
        assigned = await self._db.get(org_id, assignment.profile_id) if assignment.profile_id else None
        profile = assigned or await self.default(org_id)
        effective = VmCaps.clamped(self.settings_of(profile), await self._caps.get())
        served = self.served(profile, effective).model_copy(
            update={'docker': self.docker_for(producer.kind, effective)}
        )
        return ProducerVmProfile(
            **served.model_dump(),
            volume_gib=await VolumeSizes.effective(org_id, producer, effective),
            **self._access(producer.kind, profile, assignment).model_dump(),
        )

    @staticmethod
    def docker_for(kind: str, effective: VmProfileSettings) -> bool:
        """Whether a VM of producer *kind* runs Docker: a person's always, an app's or a space's as the profile says."""
        return kind not in (APP, SPACE) or effective.docker
