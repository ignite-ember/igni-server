"""The token endpoint's two VM grants: a person's sign-in for their VM's credential, and a VM's exchange.

Every exchange rotates the credential; the credential just before the
current one may be presented once while the current has never been — a
lost write, retried: the current is invalidated, a new one issued and the
retry audited; anything else rotated-away presented again revokes the
family (`app.services.cloud.vm_credentials`, `docs/service-identity.md` §16).

A sign-in may name its `occasion`: `scheduled_task` is the gateway
binding the VM with the person's live session because a scheduled task
needs it. It never undoes a revocation somebody chose — an admin's, the
person's own, or reuse — which only the person's own sign-in does. An
exchange may name its `use`: a person's family moves its 90-day idle
clock only for a client or a successful scheduled run, never for a bare
renewal (`use=none`); one that names none counts, as it always did.

A person whose group runs igni only on their computers is refused both —
`invalid_grant` with `reason: group_local_only` — so a VM somehow still
awake cannot renew (igni-core `docs/design/local-cloud-switch.md` §6.3).
The family is not revoked: moving the group back lets the VM renew again.

A sign-in may name `space`: one of the person's own further spaces
(§17.7). The family is that space's (`space:<id>`), its tokens the person's
session carrying the space. Everything above holds for it as for their
own VM, the person's group and standing deciding.
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging

from app.db.sql.audit_events import AuditEventDB, AuditRecord
from app.db.sql.cloud_standing import CloudStandingDB
from app.db.sql.models.app_space import SPACE
from app.db.sql.models.org_group import LOCAL
from app.db.sql.models.producer_feed import GROUP_LOCAL_ONLY
from app.db.sql.models.vm_credential import IDLE
from app.db.sql.organizations import OrganizationDB
from app.db.sql.person_spaces import PersonSpacesDB
from app.db.sql.vm_credentials import Rotation, VmCredentialsDB
from app.security.producer import ProducerRef
from app.services.auth.jwt_service import JWTService, PERSON
from app.services.cloud.scheduled_sign_ins import ScheduledSignIns
from app.services.cloud.vm_credential_records import VmCredentialRecord
from app.services.cloud.vm_credential_string import VmCredentialString
from app.services.cloud.vm_credential_uses import VmCredentialUse
from app.services.cloud.vm_credentials import VmCredentials
from app.services.cloud.vm_holders import HolderGone, TOKEN_LIFETIME, VmHolders
from app.services.cloud.vm_sign_in_occasions import VmSignInOccasion
from app.services.cloud.vm_sign_in_results import VmSignInResult
from app.services.identity.errors import OAuthError
from app.services.identity.people_in_organisations import PeopleInOrganisations
from app.services.identity.token_requests import IssuedTokens, TokenRequest

logger = logging.getLogger(__name__)

#: The person's own sign-in, exchanged for their VM's credential.
VM_SIGN_IN = 'urn:igni:params:oauth:grant-type:vm-sign-in'
#: A VM credential, exchanged for a short-lived token and its successor.
VM_CREDENTIAL = 'urn:igni:params:oauth:grant-type:vm-credential'
VM_GRANTS = (VM_SIGN_IN, VM_CREDENTIAL)
#: The audit route of a retried exchange: its own event in the organisation's trail.
RETRIED_ROUTE = 'vm-credential/retried'


class VmCredentialGrants:
    def __init__(
        self,
        *,
        credentials: VmCredentials | None = None,
        db: VmCredentialsDB | None = None,
        organizations: OrganizationDB | None = None,
        holders: VmHolders | None = None,
        people: PeopleInOrganisations | None = None,
        tokens: JWTService | None = None,
        standing: CloudStandingDB | None = None,
        sign_ins: ScheduledSignIns | None = None,
        spaces: PersonSpacesDB | None = None,
    ) -> None:
        self._credentials = credentials or VmCredentials()
        self._db = db or VmCredentialsDB()
        self._organizations = organizations or OrganizationDB()
        self._holders = holders or VmHolders()
        self._people = people or PeopleInOrganisations()
        self._tokens = tokens or JWTService()
        self._standing = standing or CloudStandingDB()
        self._sign_ins = sign_ins or ScheduledSignIns()
        self._spaces = spaces or PersonSpacesDB()

    async def grant(self, request: TokenRequest) -> IssuedTokens:
        if request.grant_type == VM_SIGN_IN:
            return (await self.sign_in(request)).issued
        return await self._exchange(request)

    async def sign_in(self, request: TokenRequest) -> VmSignInResult:
        """The person's own sign-in — their igni session — exchanged for their VM's credential.

        Only a session: a platform, service or app token is not one, so no
        platform client can obtain a person's credential this way.
        """
        occasion = VmSignInOccasion.of(request.occasion)
        claims = self._tokens.decode_token(request.subject_token or '')
        if not claims.user_id:
            raise OAuthError.invalid_grant("subject_token must be the person's igni session")
        if claims.api_key_id:
            # A VM credential lives 90 days; a key's session buys none (§22).
            raise OAuthError.invalid_grant('a session from an API key cannot sign a VM in')
        org_id = request.organisation or claims.org_id
        if not org_id:
            raise OAuthError.invalid_request('organisation is required: this session is not pinned to one')
        if claims.org_id and org_id != claims.org_id:
            raise OAuthError.invalid_target('this session is pinned to a different organisation')
        await self._people.check(claims.user_id, org_id, issued_at=claims.issued_at)
        await self._cloud_allowed(org_id, claims.user_id)
        producer = await self._vm_of(org_id, claims.user_id, request.space)
        if occasion is not None:
            latest = await self._db.latest(org_id, producer.kind, producer.id)
            occasion.allow_after(latest.revoked_reason if latest is not None else None)
        issued = await self._credentials.issue(org_id, producer, by_kind=PERSON, by_id=claims.user_id, for_pickup=False)
        if producer.kind == PERSON:
            await self._sign_ins.withdraw(org_id, claims.user_id)
        else:
            await self._sign_ins.withdraw_space(org_id, claims.user_id, producer.id)
        return VmSignInResult(
            issued=await self._tokens_for(org_id, issued.record, vm_credential=issued.vm_credential),
            user_id=claims.user_id,
            org_id=org_id,
            credential_id=issued.record.credential_id,
            occasion=occasion,
            space_id=producer.id if producer.kind == SPACE else None,
        )

    async def _vm_of(self, org_id: str, user_id: str, space_id: str | None) -> ProducerRef:
        """The VM a sign-in is for: the person's own, or — `space` — one of their further spaces'."""
        if space_id is None:
            return ProducerRef(kind=PERSON, id=user_id)
        space = await self._spaces.get(org_id, user_id, space_id)
        if space is None:
            raise OAuthError.invalid_grant('space is not one of your spaces in this organisation')
        if space.is_default:
            raise OAuthError.invalid_grant('this is your default space, whose VM is your own: sign in without space')
        return ProducerRef(kind=SPACE, id=space.id)

    async def _exchange(self, request: TokenRequest) -> IssuedTokens:
        use = VmCredentialUse.of(request.use)
        presented = VmCredentialString.parse(request.vm_credential or '')
        if await self._organizations.get_by_id(presented.org_id) is None:
            raise OAuthError.invalid_grant('this VM credential is not valid')
        org_id = presented.org_id
        row = await self._db.get(org_id, presented.family_id)
        if row is None or row.revoked_at is not None:
            raise OAuthError.invalid_grant('this VM credential has been revoked')
        credential = VmCredentialRecord.of(org_id, row)
        if credential.idle_at(datetime.now(timezone.utc)):
            await self._db.revoke(org_id, row.id, reason=IDLE, by_id=None)
            raise OAuthError.invalid_grant('this VM credential expired after 90 days unused')
        await self._still_allowed(org_id, credential)
        person = await self._holders.of(credential.producer.kind).person_behind(org_id, credential.producer.id)
        if person is not None:
            await self._cloud_allowed(org_id, person)
        # A person's VM — their own or a space of theirs — is used only for a client or a scheduled run.
        counts = use is None or use.counts or person is None
        successor = await self._rotate(org_id, credential, presented, counts_as_use=counts)
        return await self._tokens_for(org_id, credential, vm_credential=successor.render())

    async def _rotate(
        self, org_id: str, credential: VmCredentialRecord, presented: VmCredentialString, *, counts_as_use: bool
    ) -> VmCredentialString:
        """The presented credential's successor, now the only one that works — or refused, as reuse or unknown."""
        successor = presented.successor()
        # A retry is answered two generations on: the one it was issued is invalidated.
        retried = successor.successor()
        outcome = await self._db.rotate(
            org_id,
            presented.family_id,
            generation=presented.generation,
            presented_hash=presented.secret_hash,
            successor_hash=successor.secret_hash,
            retry_hash=retried.secret_hash,
            counts_as_use=counts_as_use,
        )
        if outcome == Rotation.ROTATED:
            return successor
        if outcome == Rotation.RETRIED:
            logger.warning(
                'VM credential %s generation %d presented again before %d was: retried as %d',
                presented.family_id,
                presented.generation,
                successor.generation,
                retried.generation,
            )
            await self._audit_retry(org_id, credential, presented, successor, retried)
            return retried
        if outcome == Rotation.REUSED:
            logger.warning('VM credential %s was presented again after rotating: family revoked', presented.family_id)
            raise OAuthError.invalid_grant('this VM credential was already used; its family is revoked')
        raise OAuthError.invalid_grant('this VM credential is not valid')

    @staticmethod
    async def _audit_retry(
        org_id: str,
        credential: VmCredentialRecord,
        presented: VmCredentialString,
        invalidated: VmCredentialString,
        issued: VmCredentialString,
    ) -> None:
        """One `vm_credential_retried` event, with the generations, for an admin to see."""
        await AuditEventDB().record(
            AuditRecord(
                method='SYSTEM',
                route=RETRIED_ROUTE,
                status_code=200,
                org_id=org_id,
                target_type='vm_credential',
                target_id=presented.family_id,
                detail={
                    'event': 'vm_credential_retried',
                    'producer_kind': credential.producer.kind,
                    'producer_id': credential.producer.id,
                    'presented_generation': presented.generation,
                    'invalidated_generation': invalidated.generation,
                    'issued_generation': issued.generation,
                },
            )
        )

    async def _still_allowed(self, org_id: str, credential: VmCredentialRecord) -> None:
        """The holder may still act: revoke the family, and refuse, if not."""
        holder = self._holders.of(credential.producer.kind)
        try:
            await holder.check(org_id, credential)
        except HolderGone as gone:
            await self._db.revoke(org_id, credential.credential_id, reason=gone.revoke_reason, by_id=None)
            raise
        except OAuthError:
            await self._db.revoke(org_id, credential.credential_id, reason=holder.gone, by_id=None)
            raise

    async def _cloud_allowed(self, org_id: str, user_id: str) -> None:
        """Refuse a person whose group runs igni only on their computers; nothing is revoked."""
        standing = (await self._standing.standing(org_id, [user_id]))[user_id]
        if standing.mode == LOCAL:
            # The token first, then the sentence: the gateway and igni-client
            # read the description's first word as the stable reason.
            raise OAuthError.invalid_grant(
                f"{GROUP_LOCAL_ONLY}: this person's group runs igni only on their computers", reason=GROUP_LOCAL_ONLY
            )

    async def _tokens_for(self, org_id: str, credential: VmCredentialRecord, *, vm_credential: str) -> IssuedTokens:
        token = await self._holders.of(credential.producer.kind).token(org_id, credential.producer.id)
        return IssuedTokens(
            access_token=token, expires_in=int(TOKEN_LIFETIME.total_seconds()), vm_credential=vm_credential
        )
