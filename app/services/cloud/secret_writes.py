"""Storing, locking and removing the secrets of one level, normal and sealed.

A normal secret's value goes to VMs. A sealed one's goes to none: a service
the secret names may use it in a function, with the systems it names, and
nobody reads it back. A name is one kind per level, sealed never becomes
normal, and what an admin decided at a level above holds: a locked name
cannot be written below, and under a sealed-only level no new normal secret
is stored.
"""

from __future__ import annotations

from pydantic import SecretStr

from app.api.base_v1.schema.named_secrets import NamedSecretRecord, SecretService, SecretServices, SecretValue
from app.db.sql.models.named_secret import NamedSecret
from app.db.sql.models.sealed_secret import SealedSecret
from app.db.sql.named_secrets import NamedSecretsDB
from app.db.sql.registered_clients import RegisteredClientDB
from app.db.sql.schemas.secret_scope import SecretScope
from app.db.sql.schemas.stored_secret import StoredSealedSecret
from app.db.sql.sealed_secrets import SealedSecretsDB
from app.db.sql.secret_levels import SecretKindTaken, SecretLevelsDB
from app.db.sql.user import UserDB
from app.services.cloud.secret_errors import (
    SealedOnly,
    SealedStaysSealed,
    SecretLocked,
    SecretNotFound,
    SecretServiceRefused,
    SecretSettingsRefused,
    SecretTakenByNormal,
)
from app.services.cloud.secret_levels import SecretLevels
from app.services.cloud.secret_rules import SecretRules
from app.services.identity.organisation_extension_gate import OrganisationExtensionGate
from app.services.secrets import encrypt_secret_async


class SecretWrites:
    """One organisation's changes to its secrets. Values come in here and never go out."""

    def __init__(
        self,
        *,
        named: NamedSecretsDB | None = None,
        sealed: SealedSecretsDB | None = None,
        rules: SecretLevelsDB | None = None,
        levels: SecretLevels | None = None,
        gate: OrganisationExtensionGate | None = None,
        clients: RegisteredClientDB | None = None,
        users: UserDB | None = None,
    ) -> None:
        self._named = named or NamedSecretsDB()
        self._sealed = sealed or SealedSecretsDB()
        self._rules = rules or SecretLevelsDB()
        self._levels = levels or SecretLevels()
        self._gate = gate or OrganisationExtensionGate()
        self._clients = clients or RegisteredClientDB()
        self._users = users or UserDB()

    async def put(
        self, org_id: str, scope: SecretScope, name: str, body: SecretValue, *, by_user_id: str | None
    ) -> tuple[NamedSecretRecord, bool]:
        """The secret stored under *name*, replacing its value if there was one; True when new.

        What the body leaves out stays as it is: a sealed secret stays
        sealed, for the same services and systems.
        """
        name = SecretRules.name(name)
        value = SecretRules.value(body.value)
        above = await self._levels.above(org_id, scope)
        locked_at = {at.scope for at, locked in await self._rules.locks(org_id, above) if locked == name}
        for level in above:
            if level.scope in locked_at:
                raise SecretLocked(name, level.scope)
        before = await self._sealed.get(org_id, scope, name)
        row: NamedSecret | SealedSecret
        if body.sealed or (body.sealed is None and before is not None):
            row, created = await self._seal(org_id, scope, name, value, body, before, by_user_id=by_user_id)
        elif before is not None:
            raise SealedStaysSealed(name)
        else:
            row, created = await self._keep(org_id, scope, name, value, body, above, by_user_id=by_user_id)
        user = await self._users.get_by_user_id(by_user_id) if by_user_id else None
        return NamedSecretRecord.of(row, updated_by=user.email if user else None), created

    async def _seal(
        self,
        org_id: str,
        scope: SecretScope,
        name: str,
        value: str,
        body: SecretValue,
        before: SealedSecret | None,
        *,
        by_user_id: str | None,
    ) -> tuple[SealedSecret, bool]:
        known = before.services if before is not None else []
        services = sorted(set(body.services)) if body.services is not None else known
        added = set(services) - set(known)
        if added:
            refused = sorted(added - await self._gate.approved_client_ids(org_id))
            if refused:
                raise SecretServiceRefused(refused[0])
        was = [dict(address) for address in before.addresses] if before is not None else []
        secret = StoredSealedSecret.model_validate(
            {
                'name': name,
                'ciphertext': SecretStr(await encrypt_secret_async(value)),
                'services': services,
                'addresses': body.addresses if body.addresses is not None else was,
            }
        )
        try:
            return await self._sealed.put(org_id, scope, secret, by_user_id=by_user_id)
        except SecretKindTaken as exc:
            raise SecretTakenByNormal(name) from exc

    async def _keep(
        self,
        org_id: str,
        scope: SecretScope,
        name: str,
        value: str,
        body: SecretValue,
        above: list[SecretScope],
        *,
        by_user_id: str | None,
    ) -> tuple[NamedSecret, bool]:
        if body.services is not None or body.addresses is not None:
            raise SecretSettingsRefused()
        if name not in {row.name for row in await self._named.of_scope(org_id, scope)}:
            only = await self._rules.sealed_only(org_id, [*above, scope])
            for level in (*above, scope):
                if level in only:
                    raise SealedOnly(level.scope)
        ciphertext = await encrypt_secret_async(value)
        try:
            return await self._named.put(org_id, scope, name, ciphertext, by_user_id=by_user_id)
        except SecretKindTaken as exc:
            raise SealedStaysSealed(name) from exc

    async def remove(self, org_id: str, scope: SecretScope, name: str) -> None:
        """Delete it, whichever kind it is, and its lock."""
        if not (await self._sealed.remove(org_id, scope, name) or await self._named.remove(org_id, scope, name)):
            raise SecretNotFound()

    async def lock(self, org_id: str, scope: SecretScope, name: str, *, locked: bool) -> None:
        """Keep the level's secret from being replaced below it, or let it be again."""
        if not await self._rules.lock(org_id, scope, name, locked=locked):
            raise SecretNotFound()

    async def set_sealed_only(self, org_id: str, scope: SecretScope, *, sealed_only: bool) -> None:
        """Whether new secrets of the level, and of every one below it, must be sealed."""
        await self._rules.set_sealed_only(org_id, scope, sealed_only=sealed_only)

    async def services(self, org_id: str) -> SecretServices:
        """The services a sealed secret may name: those the organisation approves."""
        approved = await self._gate.approved_client_ids(org_id)
        listed = [client for client in await self._clients.all() if client.client_id in approved]
        return SecretServices(
            services=[
                SecretService(client_id=client.client_id, name=client.name)
                for client in sorted(listed, key=lambda client: (client.name.lower(), client.client_id))
            ]
        )
