"""Named secrets: name → value pairs given to the agents of a group, an app, a VM profile, a space or a person.

An org admin sets a group's, an app's, a VM profile's and a member's on
the portal; a person sets their own there too, and an app its own
spaces'. Values are encrypted at rest and never shown back: every answer
but one carries names only. The one is `for_vm`, which igni in a cloud
VM calls at session start for the merged set it puts in its agents'
shell environment — a later scope's value replacing an earlier one's of
the same name: VM profile, group, then app and space, or the person.

Refusals are the typed errors of `secret_errors`; `SecretRefusals` turns
them into HTTP answers.
"""

from __future__ import annotations

from pydantic import SecretStr

from app.api.base_v1.schema.named_secrets import (
    NamedSecretList,
    NamedSecretRecord,
    SecretUsedBy,
    SecretUsesReport,
    VmSecret,
    VmSecretSet,
)
from app.db.sql.apps import AppsDB
from app.db.sql.models.app_space import SPACE
from app.db.sql.models.named_secret import (
    APP_SCOPE,
    GROUP_SCOPE,
    NamedSecret,
    PERSON_SCOPE,
    PROFILE_SCOPE,
    SPACE_SCOPE,
)
from app.db.sql.models.secret_use import SecretUse
from app.db.sql.named_secrets import NamedSecretsDB
from app.db.sql.schemas.group import GroupNotFound
from app.db.sql.schemas.secret_scope import SecretScope
from app.db.sql.schemas.stored_secret import StoredSecret
from app.db.sql.secret_uses import SecretUsesDB
from app.db.sql.team import TeamDB
from app.db.sql.user import UserDB
from app.db.sql.vm_profiles import VmProfilesDB
from app.security.producer import ProducerCaller, ProducerRef
from app.services.auth.jwt_service import PERSON
from app.services.cloud.secret_errors import SecretNotFound, SecretScopeNotFound
from app.services.cloud.secret_rules import SecretRules
from app.services.cloud.spaces import Spaces
from app.services.cloud.vm_profile_errors import VmProfileRefused
from app.services.cloud.vm_profiles import VmProfiles
from app.services.portal.group_access import GroupAccess
from app.services.portal.group_extensions import GroupExtensions
from app.services.secrets import decrypt_secrets_async, encrypt_secret_async


class NamedSecrets:
    """One organisation's secrets: their names for admins and apps, their values for a VM only."""

    def __init__(
        self,
        *,
        db: NamedSecretsDB | None = None,
        apps: AppsDB | None = None,
        profiles: VmProfilesDB | None = None,
        users: UserDB | None = None,
        groups: GroupExtensions | None = None,
        team: TeamDB | None = None,
        uses: SecretUsesDB | None = None,
    ) -> None:
        self._db = db or NamedSecretsDB()
        self._apps = apps or AppsDB()
        self._profiles = profiles or VmProfilesDB()
        self._users = users or UserDB()
        self._groups = groups or GroupExtensions()
        self._team = team or TeamDB()
        self._uses = uses or SecretUsesDB()

    async def group(self, org_id: str, group_id: str) -> SecretScope:
        """The group's scope; `SecretScopeNotFound` for a group not in the organisation."""
        try:
            await GroupAccess().in_org(org_id=org_id, group_id=group_id)
        except GroupNotFound as exc:
            raise SecretScopeNotFound('Group not found') from exc
        return SecretScope(scope=GROUP_SCOPE, scope_id=group_id)

    async def app(self, org_id: str, app_id: str) -> SecretScope:
        if await self._apps.get(org_id, app_id) is None:
            raise SecretScopeNotFound('App not found')
        return SecretScope(scope=APP_SCOPE, scope_id=app_id)

    async def profile(self, org_id: str, profile_id: str) -> SecretScope:
        if await self._profiles.get(org_id, profile_id) is None:
            raise SecretScopeNotFound('VM profile not found')
        return SecretScope(scope=PROFILE_SCOPE, scope_id=profile_id)

    async def member(self, org_id: str, user_id: str) -> SecretScope:
        """A member's scope; `SecretScopeNotFound` for a person not in the organisation."""
        if await self._team.get_member(org_id, user_id) is None:
            raise SecretScopeNotFound('Member not found')
        return self.own(user_id)

    @staticmethod
    def own(user_id: str) -> SecretScope:
        """The signed-in person's own scope; their membership is what signed them in."""
        return SecretScope(scope=PERSON_SCOPE, scope_id=user_id)

    @staticmethod
    async def space(caller: ProducerCaller, app_id: str, external_id: str) -> tuple[str, SecretScope]:
        """The organisation and scope of the app's own space; a 403 for anyone but the app, a 404 for no such space."""
        space = await Spaces().get(caller, app_id, external_id)
        return space.org_id, SecretScope(scope=SPACE_SCOPE, scope_id=space.space_id)

    async def names(self, org_id: str, scope: SecretScope) -> NamedSecretList:
        rows = await self._db.of_scope(org_id, scope)
        people = [row.updated_by for row in rows if row.updated_by]
        addresses = {str(user.user_id): user.email for user in await self._users.by_user_ids(people)} if people else {}
        used_by = await self._used_by(org_id, scope, [row.name for row in rows])
        return NamedSecretList(
            secrets=[
                self._record(row, addresses.get(row.updated_by or '')).model_copy(
                    update={'used_by': used_by.get(row.name, [])}
                )
                for row in rows
            ]
        )

    async def report_uses(self, caller: ProducerCaller, body: SecretUsesReport) -> int:
        """The jobs in the caller's VM that name secrets, replacing what it reported before; how many were kept."""
        app_id = caller.app_id if caller.kind == SPACE else (caller.id if caller.kind != PERSON else None)
        pairs = sorted({(use.kind, use.name, secret) for use in body.uses for secret in use.secrets})
        await self._uses.replace(
            caller.org_id or '',
            producer_kind=caller.kind,
            producer_id=caller.id,
            rows=[
                SecretUse(
                    producer_kind=caller.kind,
                    producer_id=caller.id,
                    # A person is named by their account at display time, so no copy of an address is kept.
                    producer_name='' if caller.kind == PERSON else (caller.name or caller.id),
                    app_id=app_id,
                    use_kind=kind,
                    use_name=name,
                    secret_name=secret,
                )
                for kind, name, secret in pairs
            ],
        )
        return len(pairs)

    async def _used_by(self, org_id: str, scope: SecretScope, names: list[str]) -> dict[str, list[SecretUsedBy]]:
        """Per secret name, the jobs whose VMs get this scope's secrets and that name it."""
        found: dict[str, list[SecretUsedBy]] = {}
        reaches: dict[tuple[str, str], bool] = {}
        uses = await self._uses.naming(org_id, names)
        people = sorted({use.producer_id for use in uses if use.producer_kind == PERSON})
        addresses = {str(user.user_id): user.email for user in await self._users.by_user_ids(people)} if people else {}
        for use in uses:
            key = (use.producer_kind, use.producer_id)
            if key not in reaches:
                reaches[key] = await self._reaches(org_id, use, scope)
            if reaches[key]:
                found.setdefault(use.secret_name, []).append(
                    SecretUsedBy(
                        use_kind=use.use_kind,
                        use_name=use.use_name,
                        producer_kind=use.producer_kind,
                        producer_name=(
                            addresses.get(use.producer_id, 'a former member')
                            if use.producer_kind == PERSON
                            else use.producer_name
                        ),
                    )
                )
        return found

    async def _reaches(self, org_id: str, use: SecretUse, scope: SecretScope) -> bool:
        """Whether the VM that reported `use` gets this scope's secrets."""
        if scope.scope == PERSON_SCOPE:
            return use.producer_kind == PERSON and use.producer_id == scope.scope_id
        if scope.scope == SPACE_SCOPE:
            return use.producer_kind == SPACE and use.producer_id == scope.scope_id
        if scope.scope == APP_SCOPE:
            return use.app_id == scope.scope_id
        if scope.scope == GROUP_SCOPE:
            if use.producer_kind == PERSON:
                return await self._groups.group_of(use.producer_id, org_id) == scope.scope_id
            return await self._apps.group_of(org_id, use.app_id or '') == scope.scope_id
        producer = ProducerRef(kind=use.producer_kind, id=use.producer_id)
        try:
            profiles = VmProfiles()
            profile_id = await profiles.assigned(org_id, producer) or (await profiles.default(org_id)).id
        except VmProfileRefused:
            return False
        return profile_id == scope.scope_id

    async def put(
        self, org_id: str, scope: SecretScope, name: str, value: str, *, by_user_id: str | None
    ) -> tuple[NamedSecretRecord, bool]:
        """The secret stored under *name*, replacing its value if there was one; True when new."""
        name = SecretRules.name(name)
        ciphertext = await encrypt_secret_async(SecretRules.value(value))
        row, created = await self._db.put(org_id, scope, name, ciphertext, by_user_id=by_user_id)
        user = await self._users.get_by_user_id(by_user_id) if by_user_id else None
        return self._record(row, user.email if user else None), created

    async def remove(self, org_id: str, scope: SecretScope, name: str) -> None:
        if not await self._db.remove(org_id, scope, name):
            raise SecretNotFound()

    async def stored(self, org_id: str, scope: SecretScope) -> list[StoredSecret]:
        """The scope's secrets as stored, still encrypted, to carry to another scope."""
        return [
            StoredSecret(name=row.name, ciphertext=SecretStr(row.value), updated_by=row.updated_by)
            for row in await self._db.of_scope(org_id, scope)
        ]

    async def carry(self, org_id: str, scope: SecretScope, secrets: list[StoredSecret]) -> None:
        """Store *secrets* under *scope* as they were stored elsewhere, never decrypting them."""
        for secret in secrets:
            ciphertext = secret.ciphertext.get_secret_value()
            await self._db.put(org_id, scope, secret.name, ciphertext, by_user_id=secret.updated_by)

    async def forget_person(self, org_id: str, user_id: str) -> None:
        """A person left the organisation: their secrets, and the jobs their VM reported, go with them."""
        await self._db.forget(org_id, self.own(user_id))
        await self._uses.forget(org_id, producer_kind=PERSON, producer_id=user_id)

    async def for_vm(self, caller: ProducerCaller, *, in_a_vm: bool) -> VmSecretSet:
        """The merged set for the caller's VM; empty for a person's session outside a cloud VM."""
        org_id = caller.org_id or ''
        scopes = await self._scopes(org_id, caller, in_a_vm=in_a_vm)
        rank = {scope: position for position, scope in enumerate(scopes)}
        merged: dict[str, str] = {}
        for row in sorted(
            await self._db.of_scopes(org_id, scopes),
            key=lambda row: rank[SecretScope(scope=row.scope, scope_id=row.scope_id)],
        ):
            merged[row.name] = row.value
        names = sorted(merged)
        values = await decrypt_secrets_async([merged[name] for name in names])
        return VmSecretSet(
            secrets=[VmSecret(name=name, value=value) for name, value in zip(names, values, strict=True)]
        )

    async def _scopes(self, org_id: str, caller: ProducerCaller, *, in_a_vm: bool) -> list[SecretScope]:
        """The caller's scopes, in the order their values apply: profile, group, then app and space or the person."""
        if caller.kind == PERSON and not in_a_vm:
            return []
        profiles = VmProfiles()
        profile_id = await profiles.assigned(org_id, caller.ref) or (await profiles.default(org_id)).id
        scopes = [SecretScope(scope=PROFILE_SCOPE, scope_id=profile_id)]
        if caller.kind == PERSON:
            return [*scopes, *self._in_group(await self._groups.group_of(caller.id, org_id)), self.own(caller.id)]
        app_id = (caller.app_id if caller.kind == SPACE else caller.id) or ''
        scopes += self._in_group(await self._apps.group_of(org_id, app_id))
        scopes.append(SecretScope(scope=APP_SCOPE, scope_id=app_id))
        if caller.kind == SPACE:
            scopes.append(SecretScope(scope=SPACE_SCOPE, scope_id=caller.id))
        return scopes

    @staticmethod
    def _in_group(group_id: str | None) -> list[SecretScope]:
        return [SecretScope(scope=GROUP_SCOPE, scope_id=group_id)] if group_id else []

    @staticmethod
    def _record(row: NamedSecret, updated_by: str | None) -> NamedSecretRecord:
        return NamedSecretRecord(name=row.name, updated_at=row.updated_at, updated_by=updated_by)
