"""Who holds a VM credential — a person, an app or a space — and what each may still do with it.

Every exchange asks the holder's kind whether it may still act, and signs
the short-lived token it buys the way that kind's tokens are signed.

A space is an app's, or a person's further one (§17.7). A person's space
acts as its person: it may act while they are a member who may still sign
in, and its token is their session, carrying the space (`space`,
`space_name`) and the space's id as `inc`.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import timedelta
from typing import ClassVar

from app.db.sql.models.app_space import AppSpace, SPACE
from app.db.sql.models.registered_client import APP
from app.db.sql.models.vm_credential import APP_REMOVED, SIGNED_OUT, SPACE_REMOVED
from app.db.sql.organizations import OrganizationDB
from app.db.sql.person_spaces import PersonSpacesDB
from app.db.sql.registered_clients import RegisteredClientDB
from app.security.producer import ProducerRef
from app.services.auth.jwt_service import JWTService, PERSON, TokenUse
from app.services.auth.token_claims import CustomClaims
from app.services.cloud.vm_credential_records import VmCredentialRecord
from app.services.cloud.volume_sizes import VolumeSizes
from app.services.identity.errors import OAuthError
from app.services.identity.people_in_organisations import PeopleInOrganisations
from app.services.identity.space_tokens import SpaceTokens
from app.services.portal.group_extensions import GroupExtensions

#: How long the token a VM credential buys lives.
TOKEN_LIFETIME = timedelta(minutes=15)


class HolderGone(OAuthError):
    """The holder may no longer act, for a reason other than its kind's `gone`: the family is revoked with *reason*."""

    def __init__(self, refusal: OAuthError, *, reason: str) -> None:
        super().__init__(refusal.error, refusal.description, status_code=refusal.status_code, reason=refusal.reason)
        self.revoke_reason = reason


class VmHolder(ABC):
    """The producers of one kind, as holders of VM credentials."""

    kind: ClassVar[str]
    #: Why a family is revoked once its holder may no longer act.
    gone: ClassVar[str]

    @abstractmethod
    async def check(self, org_id: str, credential: VmCredentialRecord) -> None:
        """Refuse with `invalid_grant` if the credential's holder may no longer act."""

    @abstractmethod
    async def token(self, org_id: str, producer_id: str) -> str:
        """The short-lived token one exchange buys the holder."""

    async def person_behind(self, org_id: str, producer_id: str) -> str | None:
        """The person this producer's VM acts as: a person themself, or a person's space's owner; None for an app's."""
        return None


class SpaceHolder(VmHolder):
    kind = SPACE
    gone = SPACE_REMOVED

    def __init__(
        self,
        *,
        spaces: SpaceTokens | None = None,
        people_spaces: PersonSpacesDB | None = None,
        person: PersonHolder | None = None,
    ) -> None:
        self._spaces = spaces or SpaceTokens()
        self._people_spaces = people_spaces or PersonSpacesDB()
        self._person = person or PersonHolder()

    async def check(self, org_id: str, credential: VmCredentialRecord) -> None:
        own = await self._persons(org_id, credential.producer.id)
        if own is None:
            await self._live(org_id, credential.producer.id)
            return
        try:
            await self._person.check(org_id, credential.model_copy(update={'producer': self._owner(own)}))
        except OAuthError as refusal:
            # Its person left, was deactivated or signed out everywhere: as their own VM's would be.
            raise HolderGone(refusal, reason=PersonHolder.gone) from refusal

    async def token(self, org_id: str, producer_id: str) -> str:
        own = await self._persons(org_id, producer_id)
        if own is not None:
            return await self._person.token(org_id, own.owner_user_id or '', space=own)
        return self._spaces.sign(org_id, await self._live(org_id, producer_id), lifetime=TOKEN_LIFETIME)

    async def person_behind(self, org_id: str, producer_id: str) -> str | None:
        own = await self._people_spaces.by_id(org_id, producer_id)
        return own.owner_user_id if own is not None else None

    async def _persons(self, org_id: str, space_id: str) -> AppSpace | None:
        """The person's further space by this id; None for an app's (or none). Refuses a deleted or default one."""
        if await self._spaces.live(org_id, space_id) is not None:
            return None
        own = await self._people_spaces.by_id(org_id, space_id)
        if own is None:
            return None
        if own.is_default:
            raise OAuthError.invalid_grant("a default space's VM is its person's own: it holds no space credential")
        return own

    @staticmethod
    def _owner(space: AppSpace) -> ProducerRef:
        return ProducerRef(kind=PERSON, id=space.owner_user_id or '')

    async def _live(self, org_id: str, space_id: str) -> AppSpace:
        space = await self._spaces.live(org_id, space_id)
        if space is None:
            raise OAuthError.invalid_grant('this space no longer exists')
        return space


class AppHolder(VmHolder):
    kind = APP
    gone = APP_REMOVED

    def __init__(self, *, clients: RegisteredClientDB | None = None, tokens: JWTService | None = None) -> None:
        self._clients = clients or RegisteredClientDB()
        self._tokens = tokens or JWTService()

    async def check(self, org_id: str, credential: VmCredentialRecord) -> None:
        client = await self._clients.app(org_id, credential.producer.id)
        if client is None or client.state != 'approved':
            raise OAuthError.invalid_grant('this app is no longer registered')

    async def token(self, org_id: str, producer_id: str) -> str:
        client = await self._clients.app(org_id, producer_id)
        return self._tokens.sign(
            subject=producer_id,
            audience=self._tokens.issuer,
            use=TokenUse.APP,
            lifetime=TOKEN_LIFETIME,
            claims=CustomClaims(org=org_id, kind=APP, name=client.name if client else ''),
        )


class PersonHolder(VmHolder):
    kind = PERSON
    gone = SIGNED_OUT

    def __init__(
        self,
        *,
        people: PeopleInOrganisations | None = None,
        organizations: OrganizationDB | None = None,
        groups: GroupExtensions | None = None,
        tokens: JWTService | None = None,
    ) -> None:
        self._people = people or PeopleInOrganisations()
        self._organizations = organizations or OrganizationDB()
        self._groups = groups or GroupExtensions()
        self._tokens = tokens or JWTService()

    async def check(self, org_id: str, credential: VmCredentialRecord) -> None:
        await self._people.check(credential.producer.id, org_id, issued_at=int(credential.created_at.timestamp()))

    async def token(self, org_id: str, producer_id: str, *, space: AppSpace | None = None) -> str:
        """The person's session for their VM: their own, or — *space* — their further space's (§17.7)."""
        organisation = await self._organizations.get_by_id(org_id)
        return self._tokens.create_token(
            producer_id,
            expires_delta=TOKEN_LIFETIME,
            org_id=org_id,
            org_name=str(organisation.display_name or organisation.slug or '') if organisation else None,
            group=await self._groups.group_of(producer_id, org_id),
            # The feed's incarnation of the VM: the membership, or the space's id.
            incarnation=(
                space.id
                if space is not None
                else await VolumeSizes.incarnation(org_id, ProducerRef(kind=PERSON, id=producer_id))
            ),
            space_id=space.id if space is not None else None,
            space_name=space.name if space is not None else None,
        )

    async def person_behind(self, org_id: str, producer_id: str) -> str | None:
        return producer_id


class VmHolders:
    """The holder of each producer kind."""

    def __init__(self, *, holders: list[VmHolder] | None = None) -> None:
        person = PersonHolder()
        self._by_kind = {holder.kind: holder for holder in holders or [person, AppHolder(), SpaceHolder(person=person)]}

    def of(self, kind: str) -> VmHolder:
        return self._by_kind[kind]
