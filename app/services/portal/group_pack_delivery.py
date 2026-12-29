"""The answer to igni's pack poll: a signed pack, a signed "no pack", or "not modified"."""

from __future__ import annotations

from dataclasses import dataclass
import hashlib

from app.api.base_v1.schema.portal.group_pack import OrgGroupPack, SignedNoPack, SignedOrgGroupPack
from app.api.base_v1.schema.workspace_access import WorkspaceAccess
from app.db.sql.models.app_space import SPACE
from app.security.producer import ProducerCaller, ProducerRef
from app.services.auth.jwt_service import PERSON
from app.services.cloud.approvals_policy import ApprovalsPolicy
from app.services.cloud.vm_profile_errors import ProducerNotInOrg
from app.services.cloud.vm_profiles import VmProfiles
from app.services.portal.group_approvals import GroupApprovalsService
from app.services.portal.group_pack_service import GroupPackService
from app.services.portal.group_pack_signature import GroupPackSigner


@dataclass(frozen=True)
class PackAnswer:
    """The ETag of the current answer and the body, which is `None` when the client already holds it."""

    etag: str
    body: SignedOrgGroupPack | SignedNoPack | None = None


class GroupPackDelivery:
    """Builds the pack answer for one account or app, signing only when the client lacks it.

    igni polls every few minutes from every running session, and the
    answer is almost always "same as before". The ETag is computed first
    and the signature only when it does not match, so the common poll is
    a 304 with no body and no signing.
    """

    def __init__(
        self,
        *,
        packs: GroupPackService | None = None,
        signer: GroupPackSigner | None = None,
        approvals: ApprovalsPolicy | None = None,
        profiles: VmProfiles | None = None,
        group_approvals: GroupApprovalsService | None = None,
    ) -> None:
        self._packs = packs or GroupPackService()
        self._signer = signer or GroupPackSigner()
        self._approvals = approvals or ApprovalsPolicy()
        self._profiles = profiles or VmProfiles()
        self._group_approvals = group_approvals or GroupApprovalsService()

    async def answer(
        self, *, user_id: str, org_id: str | None, held_etag: str | None, space_id: str | None = None
    ) -> PackAnswer:
        """The pack for the group `user_id` is in within `org_id`, revalidated against `held_etag`.

        For igni in one of their further spaces (*space_id*, §17.7) the pack
        is still theirs; what may be opened in the workspace is the space's.

        The ETag is bound to what the signature depends on (who it is
        signed for, and with which key — `GroupPackSigner.binding`), so a
        304 never leaves a client holding a pack signed for somebody else
        or with a key that has since been rotated out.

        The group's approval settings ride it as `approvals`
        (`docs/group-approvals.md`); a group without any leaves the pack,
        its signature and its ETag as they were.
        """
        pack = await self._packs.get_my_group_pack(user_id=user_id, org_id=org_id)
        if pack is not None and pack.org_id:
            pack = pack.model_copy(
                update={'approvals': await self._group_approvals.for_person_pack(pack.org_id, pack.group_id)}
            )
        vm = ProducerRef(kind=SPACE, id=space_id) if space_id else ProducerRef(kind=PERSON, id=user_id)
        workspace = await self._workspace(org_id, vm)
        return self._answer(pack, subject=user_id, org_id=org_id, held_etag=held_etag, workspace=workspace)

    async def answer_machine(self, caller: ProducerCaller, *, held_etag: str | None) -> PackAnswer:
        """The pack of the group an app is in, signed for the app or for one of its spaces (`caller`)."""
        org_id = str(caller.org_id)
        pack = await self._packs.get_app_group_pack(app_id=caller.app_id or caller.id, org_id=org_id)
        if pack is not None:
            # The app's approvals policy and its users' modes, signed with the rest, for its VM and its spaces'.
            pack = pack.model_copy(
                update={
                    'approvals': await self._approvals.for_pack(caller),
                    'user_modes': await self._approvals.user_modes(caller),
                }
            )
        workspace = await self._workspace(org_id, caller.ref)
        return self._answer(pack, subject=caller.id, org_id=org_id, held_etag=held_etag, workspace=workspace)

    async def _workspace(self, org_id: str | None, producer: ProducerRef) -> WorkspaceAccess | None:
        """What the producer's VM profile lets people open; None for a producer in no organisation."""
        if not org_id:
            return None
        try:
            return await self._profiles.access(org_id, producer)
        except ProducerNotInOrg:
            return None

    def _answer(
        self,
        pack: OrgGroupPack | None,
        *,
        subject: str,
        org_id: str | None,
        held_etag: str | None,
        workspace: WorkspaceAccess | None,
    ) -> PackAnswer:
        """*pack* signed for *subject* in *org_id*, or a signed "no pack"; nothing when *held_etag* is current.

        Either one carries *workspace*.
        """
        if pack is None:
            etag = self._absent_etag(self._signer.binding(subject=subject, org_id=org_id), workspace)
            if held_etag == etag:
                return PackAnswer(etag=etag)
            return PackAnswer(
                etag=etag,
                body=SignedNoPack(
                    signed_pack=self._signer.sign_absence(subject=subject, org_id=org_id, workspace=workspace)
                ),
            )
        pack = pack.model_copy(update={'workspace': workspace})

        etag = pack.etag(bound_to=self._signer.binding(subject=subject, org_id=pack.org_id))
        if held_etag == etag:
            return PackAnswer(etag=etag)
        signed = self._signer.sign(pack, subject=subject, org_id=pack.org_id)
        return PackAnswer(
            etag=etag, body=SignedOrgGroupPack(**pack.model_dump(), org_id=pack.org_id, signed_pack=signed)
        )

    @staticmethod
    def _absent_etag(binding: str, workspace: WorkspaceAccess | None) -> str:
        """A cache validator for "no pack", bound like a pack's. Not a signature, hence `usedforsecurity=False`."""
        carried = f'|{workspace.model_dump_json()}' if workspace is not None else ''
        digest = hashlib.md5(f'no-pack|{binding}{carried}'.encode(), usedforsecurity=False)
        return f'"{digest.hexdigest()}"'
