"""A group's approval settings: tier rules, signing tier, DocChain project and approvers.

See `docs/group-approvals.md`.
"""

from fastapi import APIRouter, Depends, Request, status

from app.api.base_v1.schema.approvals import GroupApprovals
from app.api.base_v1.schema.audit_detail import Change, GroupApprovalsSetAudit
from app.api.base_v1.schema.portal.user import PortalUser
from app.middlewares.request_audit import RequestAudit
from app.security.portal_auth import require_admin
from app.services.portal.group_approvals import GroupApprovalsService

router = APIRouter()


@router.get('/groups/{group_id}/approvals', response_model=GroupApprovals, status_code=status.HTTP_200_OK)
async def get_group_approvals(
    group_id: str,
    current_user: PortalUser = Depends(require_admin),
) -> GroupApprovals:
    """The group's approval settings; all empty when it has none. Admin-only."""
    return await GroupApprovalsService().of_group(current_user.org_id, group_id)


@router.put('/groups/{group_id}/approvals', response_model=GroupApprovals, status_code=status.HTTP_200_OK)
async def set_group_approvals(
    request: Request,
    group_id: str,
    body: GroupApprovals,
    current_user: PortalUser = Depends(require_admin),
) -> GroupApprovals:
    """Make the group's approval settings these; all empty clears them. Admin-only.

    They reach each of the group's people at igni's next pack poll. Every
    approver has to be an active member of the organisation (422 names
    who is not). Audited with the settings before and after.
    """
    change = await GroupApprovalsService().replace(current_user.org_id, group_id, body, by_user_id=current_user.user_id)
    if change.before != change.after:
        RequestAudit.of(request).add_detail(
            GroupApprovalsSetAudit(
                approvals=Change(was=change.before.model_dump_json(), now=change.after.model_dump_json())
            )
        )
    return change.after
