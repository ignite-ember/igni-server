"""VM profiles, who has which, and the platform's caps and organisations' quotas.

Profiles and their assignment are an organisation's own data, in its
database. The caps and quotas are the deployment's, on the shared plane.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.named_secret import PROFILE_SCOPE
from app.db.sql.models.org_app import OrgApp
from app.db.sql.models.org_group import OrgGroup
from app.db.sql.models.org_group_vm_profile import OrgGroupVmProfile
from app.db.sql.models.org_vm_quota import OrgVmQuota
from app.db.sql.models.platform_vm_caps import PlatformVmCaps
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.secret_levels import SecretLevelsDB
from app.db.sql.tenancy import TenantData
from app.utils.singleton import SingletonMeta


class VmProfileNameTaken(ValueError):
    """Another profile of the organisation has this name."""


class VmProfilesDB(TenantData):
    """One organisation's profiles and their assignment to groups and apps."""

    async def default(self, org_id: str, standard: VmProfile) -> VmProfile:
        """The organisation's default profile, made from *standard* the first time it is asked for."""
        async with self.session_scope(org_id) as session:
            found = (await session.execute(select(VmProfile).where(VmProfile.is_default))).scalars().first()
            if found is not None:
                return found
            await session.execute(
                insert(VmProfile)
                .values(
                    id=standard.id,
                    name=standard.name,
                    is_default=True,
                    memory_mib=standard.memory_mib,
                    normal_memory_mib=standard.normal_memory_mib,
                    vcpus=standard.vcpus,
                    idle_before_pause_s=standard.idle_before_pause_s,
                    expected_memory_mib=standard.expected_memory_mib,
                    packages=standard.packages,
                    setup_script=standard.setup_script,
                    volume_gib=standard.volume_gib,
                    volume_max_gib=standard.volume_max_gib,
                    erase_after_idle_days=standard.erase_after_idle_days,
                    internet=standard.internet,
                    terminal=standard.terminal,
                    files=standard.files,
                    privileged_paths=standard.privileged_paths,
                    pause_max_s=standard.pause_max_s,
                )
                .on_conflict_do_nothing()
            )
        async with self.session_scope(org_id) as session:
            made = (await session.execute(select(VmProfile).where(VmProfile.is_default))).scalars().first()
            assert made is not None
            return made

    async def all(self, org_id: str) -> list[VmProfile]:
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(VmProfile).order_by(VmProfile.is_default.desc(), VmProfile.name))
            return list(rows.scalars().all())

    async def get(self, org_id: str, profile_id: str) -> VmProfile | None:
        async with self.session_scope(org_id) as session:
            return await session.get(VmProfile, profile_id)

    async def add(self, org_id: str, profile: VmProfile) -> VmProfile:
        try:
            async with self.session_scope(org_id) as session:
                session.add(profile)
        except IntegrityError as exc:
            raise VmProfileNameTaken(profile.name) from exc
        return profile

    async def replace(self, org_id: str, profile: VmProfile) -> VmProfile:
        """Give the stored profile of `profile.id` every setting of *profile*, an unsaved row, and its editor."""
        try:
            async with self.session_scope(org_id) as session:
                await session.execute(
                    update(VmProfile)
                    .where(VmProfile.id == profile.id)
                    .values(
                        name=profile.name,
                        memory_mib=profile.memory_mib,
                        normal_memory_mib=profile.normal_memory_mib,
                        vcpus=profile.vcpus,
                        idle_before_pause_s=profile.idle_before_pause_s,
                        expected_memory_mib=profile.expected_memory_mib,
                        packages=profile.packages,
                        setup_script=profile.setup_script,
                        volume_gib=profile.volume_gib,
                        volume_max_gib=profile.volume_max_gib,
                        erase_after_idle_days=profile.erase_after_idle_days,
                        internet=profile.internet,
                        privileged_paths=profile.privileged_paths,
                        egress_hosts=profile.egress_hosts,
                        docker=profile.docker,
                        terminal=profile.terminal,
                        files=profile.files,
                        pause_max_s=profile.pause_max_s,
                        updated_by_user_id=profile.updated_by_user_id,
                        updated_at=datetime.now(timezone.utc),
                    )
                )
        except IntegrityError as exc:
            raise VmProfileNameTaken(profile.name) from exc
        found = await self.get(org_id, profile.id)
        assert found is not None
        return found

    async def set_privileged_paths(
        self, org_id: str, profile_id: str, paths: list[str], *, by_user_id: str
    ) -> VmProfile:
        """Give the profile exactly *paths* as its privileged paths, and its editor."""
        async with self.session_scope(org_id) as session:
            await session.execute(
                update(VmProfile)
                .where(VmProfile.id == profile_id)
                .values(privileged_paths=paths, updated_by_user_id=by_user_id, updated_at=datetime.now(timezone.utc))
            )
        found = await self.get(org_id, profile_id)
        assert found is not None
        return found

    async def request_layer_rebuild(self, org_id: str, profile_id: str) -> VmProfile | None:
        """Record now as when the profile's layer was asked to be built again; None when there is no such profile."""
        async with self.session_scope(org_id) as session:
            await session.execute(
                update(VmProfile).where(VmProfile.id == profile_id).values(layer_rebuild_at=func.now())
            )
        return await self.get(org_id, profile_id)

    async def remove(self, org_id: str, profile_id: str) -> None:
        """Delete it and its secrets; the groups and apps that had it go back to the default (`SET NULL`)."""
        async with self.session_scope(org_id) as session:
            profile = await session.get(VmProfile, profile_id)
            if profile is not None:
                for statement in SecretLevelsDB.forgetting(PROFILE_SCOPE, [profile_id]):
                    await session.execute(statement)
                await session.delete(profile)

    async def groups(self, org_id: str) -> list[OrgGroup]:
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(OrgGroup).order_by(OrgGroup.is_default.desc(), OrgGroup.name))
            return list(rows.scalars().all())

    async def apps(self, org_id: str) -> list[OrgApp]:
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(OrgApp).order_by(OrgApp.created_at))
            return list(rows.scalars().all())

    async def assign_group(self, org_id: str, group_id: str, profile_id: str | None) -> bool:
        async with self.session_scope(org_id) as session:
            group = await session.get(OrgGroup, group_id)
            if group is None:
                return False
            group.vm_profile_id = profile_id
            return True

    async def assign_app(self, org_id: str, app_id: str, profile_id: str | None) -> bool:
        async with self.session_scope(org_id) as session:
            app = await session.get(OrgApp, app_id)
            if app is None:
                return False
            app.vm_profile_id = profile_id
            return True

    async def of_group(self, org_id: str, group_id: str) -> str | None:
        async with self.session_scope(org_id) as session:
            group = await session.get(OrgGroup, group_id)
            return group.vm_profile_id if group is not None else None

    async def space_profiles(self, org_id: str, group_ids: list[str] | None = None) -> dict[str, list[str]]:
        """The profiles each group lists for its people's further spaces (every group's, for None)."""
        query = select(OrgGroupVmProfile.group_id, OrgGroupVmProfile.vm_profile_id).order_by(
            OrgGroupVmProfile.group_id, OrgGroupVmProfile.created_at, OrgGroupVmProfile.vm_profile_id
        )
        if group_ids is not None:
            query = query.where(OrgGroupVmProfile.group_id.in_(group_ids))
        listed: dict[str, list[str]] = {}
        async with self.session_scope(org_id) as session:
            for group_id, profile_id in (await session.execute(query)).all():
                listed.setdefault(str(group_id), []).append(str(profile_id))
        return listed

    async def group_spaces(self, org_id: str, group_id: str) -> tuple[str | None, int, list[VmProfile]] | None:
        """The group's own profile id (None for the default), its `max_spaces`, and the profiles it lists, in order.

        None for no such group.
        """
        async with self.session_scope(org_id) as session:
            group = await session.get(OrgGroup, group_id)
            if group is None:
                return None
            rows = await session.execute(
                select(VmProfile)
                .join(OrgGroupVmProfile, OrgGroupVmProfile.vm_profile_id == VmProfile.id)
                .where(OrgGroupVmProfile.group_id == group_id)
                .order_by(OrgGroupVmProfile.created_at, OrgGroupVmProfile.vm_profile_id)
            )
            return group.vm_profile_id, group.max_spaces, list(rows.scalars().all())

    async def set_space_profiles(
        self, org_id: str, group_id: str, profile_ids: list[str], *, max_spaces: int
    ) -> OrgGroup | None:
        """Give the group exactly these further profiles and this limit, in one transaction; None for no group.

        A profile kept on the list keeps its row, so the order it was first
        listed in stays.
        """
        async with self.session_scope(org_id) as session:
            group = await session.get(OrgGroup, group_id, with_for_update=True)
            if group is None:
                return None
            group.max_spaces = max_spaces
            await session.execute(
                delete(OrgGroupVmProfile).where(
                    OrgGroupVmProfile.group_id == group_id, OrgGroupVmProfile.vm_profile_id.not_in(profile_ids)
                )
            )
            if profile_ids:
                await session.execute(
                    insert(OrgGroupVmProfile)
                    .values([{'group_id': group_id, 'vm_profile_id': profile_id} for profile_id in profile_ids])
                    .on_conflict_do_nothing()
                )
            return group

    async def of_app(self, org_id: str, app_id: str) -> tuple[bool, str | None]:
        """Whether the app exists in the organisation, and its profile."""
        async with self.session_scope(org_id) as session:
            app = await session.get(OrgApp, app_id)
            return (app is not None, app.vm_profile_id if app is not None else None)


class PlatformVmCapsDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def get(self) -> PlatformVmCaps | None:
        async with self.session_scope() as session:
            return await session.get(PlatformVmCaps, 1)

    async def put(self, caps: PlatformVmCaps) -> PlatformVmCaps:
        async with self.session_scope() as session:
            caps.id = 1
            caps.updated_at = datetime.now(timezone.utc)
            return await session.merge(caps)


class OrgVmQuotaDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def get(self, org_id: str) -> OrgVmQuota | None:
        async with self.session_scope() as session:
            return await session.get(OrgVmQuota, org_id)

    async def put(self, quota: OrgVmQuota) -> OrgVmQuota:
        async with self.session_scope() as session:
            quota.updated_at = datetime.now(timezone.utc)
            return await session.merge(quota)

    async def all(self) -> list[OrgVmQuota]:
        async with self.session_scope() as session:
            return list((await session.execute(select(OrgVmQuota))).scalars().all())
