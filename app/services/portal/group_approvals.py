"""A group's approval settings: an org admin sets them, and each of its people's packs carries them.

`docs/group-approvals.md`. igni-core reads them from the pack's `approvals`
claim (`ApprovalsPolicy`): it labels each ask with a tier, publishes its
asks to the DocChain project for the approvers to decide, and from the
signing tier up lets a call run only on a decision signed on a phone.
A person's pack carries them with mode `ask`, which is what a person's igni
does without them, so they change nothing else.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import logging

from fastapi import HTTPException, status
from pydantic import BaseModel, ValidationError

from app.api.base_v1.schema.approvals import GroupApprovalRules, GroupApprovals, PackApprovals
from app.db.sql.group_approvals import GroupApprovalsDB, StoredGroupApprovals
from app.db.sql.group_summaries import GroupSummariesDB
from app.db.sql.models.org_app import ASK
from app.db.sql.team import TeamDB

logger = logging.getLogger(__name__)


class GroupApprovalsChange(BaseModel):
    """A group's approval settings as they were and as they are now."""

    before: GroupApprovals
    after: GroupApprovals


class GroupApprovalsService:
    """Reads and sets a group's approval settings, and gives a person's pack its claim."""

    def __init__(
        self,
        *,
        store: GroupApprovalsDB | None = None,
        team: TeamDB | None = None,
        groups: GroupSummariesDB | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._store = store or GroupApprovalsDB()
        self._team = team or TeamDB()
        self._groups = groups or GroupSummariesDB()
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    async def of_group(self, org_id: str, group_id: str) -> GroupApprovals:
        """The group's settings, all empty when it has none."""
        stored = await self._store.of_group(org_id, group_id)
        if stored is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='Group not found')
        return self._read(stored, group_id=group_id)

    async def replace(
        self, org_id: str, group_id: str, settings: GroupApprovals, *, by_user_id: str | None
    ) -> GroupApprovalsChange:
        """Make the group's settings these. Every approver has to be an active member of the organisation."""
        strangers = set(settings.approvers) - await self._team.active_among(org_id, settings.approvers)
        if strangers:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f'Not an active member of this organisation: {", ".join(sorted(strangers))}',
            )
        before = await self._store.replace(
            org_id,
            group_id,
            rules=None if settings.is_empty else settings.rules().model_dump_json(),
            approvers=settings.approvers,
            by_user_id=by_user_id,
            at=self._clock(),
        )
        if before is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='Group not found')
        return GroupApprovalsChange(before=self._read(before, group_id=group_id), after=settings)

    async def for_person_pack(self, org_id: str, group_id: str) -> PackApprovals | None:
        """The `approvals` claim of a pack for a person in the group; None while it has no settings.

        An approver who is no longer an active member is left out, so a
        person who left the organisation is never asked to decide.
        """
        stored = await self._store.of_group(org_id, group_id)
        if stored is None or stored.rules is None:
            return None
        settings = self._read(stored, group_id=group_id)
        approvers = sorted(await self._team.active_among(org_id, settings.approvers))
        return PackApprovals(
            mode=ASK,
            set_on=f'group {group_id}',
            tiers=list(settings.tiers) or None,
            require_signed_from_tier=settings.require_signed_from_tier,
            docchain_project=settings.docchain_project,
            approvers=approvers or None,
        )

    async def approvers_of(self, org_id: str, user_id: str) -> set[str]:
        """Who decides the person's asks: the active approvers their group names, as their pack names them.

        Empty for a person in no group, or whose group names nobody, in which case they decide their own agent's
        asks. Read only: a person in no group is not put in one here.
        """
        group = await self._groups.get_active_user_group_summary(user_id, org_id)
        if group is None or group.org_id != org_id:
            return set()
        stored = await self._store.of_group(org_id, group.id)
        if stored is None or not stored.approvers:
            return set()
        return await self._team.active_among(org_id, stored.approvers)

    @staticmethod
    def _read(stored: StoredGroupApprovals, *, group_id: str) -> GroupApprovals:
        """The stored settings. Rules that no longer read are logged and read as none, rather than fail a pack."""
        rules: GroupApprovalRules | None = None
        if stored.rules is not None:
            try:
                rules = GroupApprovalRules.model_validate_json(stored.rules)
            except ValidationError as exc:
                logger.warning("Group %s's approval settings do not read; none apply: %s", group_id, exc)
        return GroupApprovals.of(rules, stored.approvers)
