"""The levels secrets are kept at, and which of them reach a producer.

Later wins: organisation → VM profile → group → app → space, or
organisation → VM profile → group → person.
"""

from __future__ import annotations

from app.db.sql.apps import AppsDB
from app.db.sql.models.app_space import SPACE
from app.db.sql.models.named_secret import (
    APP_SCOPE,
    GROUP_SCOPE,
    ORGANISATION_SCOPE,
    PERSON_SCOPE,
    PROFILE_SCOPE,
    SPACE_SCOPE,
)
from app.db.sql.schemas.secret_scope import SecretScope
from app.db.sql.spaces import SpacesDB
from app.db.sql.vm_profiles import VmProfilesDB
from app.security.producer import ProducerCaller
from app.services.auth.jwt_service import PERSON
from app.services.cloud.vm_profiles import VmProfiles
from app.services.portal.group_extensions import GroupExtensions


class SecretLevels:
    """One organisation's levels, in the order their secrets apply."""

    def __init__(
        self,
        *,
        apps: AppsDB | None = None,
        profiles: VmProfilesDB | None = None,
        spaces: SpacesDB | None = None,
        groups: GroupExtensions | None = None,
    ) -> None:
        self._apps = apps or AppsDB()
        self._profiles = profiles or VmProfilesDB()
        self._spaces = spaces or SpacesDB()
        self._groups = groups or GroupExtensions()

    @staticmethod
    def organisation(org_id: str) -> SecretScope:
        return SecretScope(scope=ORGANISATION_SCOPE, scope_id=org_id)

    async def of_caller(self, caller: ProducerCaller, *, in_a_vm: bool) -> list[SecretScope]:
        """What reaches the caller's VM, earliest first; nothing for a person's session outside a cloud VM."""
        if caller.kind == PERSON and not in_a_vm:
            return []
        org_id = caller.org_id or ''
        profiles = VmProfiles()
        profile_id = await profiles.assigned(org_id, caller.ref) or (await profiles.default(org_id)).id
        scopes = [self.organisation(org_id), SecretScope(scope=PROFILE_SCOPE, scope_id=profile_id)]
        if caller.kind == PERSON:
            own = SecretScope(scope=PERSON_SCOPE, scope_id=caller.id)
            return [*scopes, *self._in_group(await self._groups.group_of(caller.id, org_id)), own]
        app_id = (caller.app_id if caller.kind == SPACE else caller.id) or ''
        scopes += self._in_group(await self._apps.group_of(org_id, app_id))
        scopes.append(SecretScope(scope=APP_SCOPE, scope_id=app_id))
        if caller.kind == SPACE:
            scopes.append(SecretScope(scope=SPACE_SCOPE, scope_id=caller.id))
        return scopes

    async def above(self, org_id: str, scope: SecretScope) -> list[SecretScope]:
        """The levels an admin decides for *scope* at, highest first: they may lock its names or refuse normal ones."""
        if scope.scope == ORGANISATION_SCOPE:
            return []
        organisation = self.organisation(org_id)
        if scope.scope == PROFILE_SCOPE:
            return [organisation]
        if scope.scope == GROUP_SCOPE:
            return [organisation, await self._profile_of_group(org_id, scope.scope_id)]
        if scope.scope == PERSON_SCOPE:
            return [
                organisation,
                *await self._through_group(org_id, await self._groups.group_of(scope.scope_id, org_id)),
            ]
        app_id = scope.scope_id
        if scope.scope == SPACE_SCOPE:
            space = await self._spaces.get(org_id, scope.scope_id)
            app_id = space.owning_app_id if space is not None else ''
        app = await self._apps.get(org_id, app_id)
        if app is not None and app.group_id:
            return [organisation, *await self._through_group(org_id, app.group_id)]
        return [organisation, await self._profile(org_id, app.vm_profile_id if app is not None else None)]

    async def _through_group(self, org_id: str, group_id: str | None) -> list[SecretScope]:
        if group_id is None:
            return [await self._profile(org_id, None)]
        return [await self._profile_of_group(org_id, group_id), *self._in_group(group_id)]

    async def _profile_of_group(self, org_id: str, group_id: str) -> SecretScope:
        return await self._profile(org_id, await self._profiles.of_group(org_id, group_id))

    @staticmethod
    async def _profile(org_id: str, profile_id: str | None) -> SecretScope:
        """The profile's level, or the default's for None."""
        return SecretScope(scope=PROFILE_SCOPE, scope_id=profile_id or (await VmProfiles().default(org_id)).id)

    @staticmethod
    def _in_group(group_id: str | None) -> list[SecretScope]:
        return [SecretScope(scope=GROUP_SCOPE, scope_id=group_id)] if group_id else []
