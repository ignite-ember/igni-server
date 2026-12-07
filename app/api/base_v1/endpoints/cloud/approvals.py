"""`/v1/apps/{app_id}/approvals` and a space's: how the tool calls in an app's VMs are approved.

The app's own token only. The app reads the policy an org admin set on
it, and sets each of its spaces' own, never looser than its own
(igni-core `docs/design/sandbox-approvals.md`).
"""

from fastapi import APIRouter, Depends, Path, Request

from app.api.base_v1.schema.approvals import AppApprovals, SpaceApprovals, SpaceApprovalsRequest
from app.api.base_v1.schema.audit_detail import Change, SpaceApprovalsSetAudit
from app.api.base_v1.schema.spaces import EXTERNAL_ID_PATTERN
from app.middlewares.request_audit import RequestAudit
from app.security.producer import ProducerCaller, require_producer
from app.services.cloud.approvals_policy import ApprovalsPolicy

router = APIRouter(prefix='/apps/{app_id}')

ExternalId = Path(pattern=EXTERNAL_ID_PATTERN, description="The app's own name for its user")


@router.get('/approvals', response_model=AppApprovals)
async def app_approvals(app_id: str, caller: ProducerCaller = Depends(require_producer)) -> AppApprovals:
    """The app's approvals policy, which its org admin sets on the app's page."""
    return await ApprovalsPolicy().app(caller, app_id)


@router.get('/spaces/{external_id}/approvals', response_model=SpaceApprovals)
async def space_approvals(
    app_id: str, external_id: str = ExternalId, caller: ProducerCaller = Depends(require_producer)
) -> SpaceApprovals:
    """The space's own policy, its app's, and the one its VM runs with."""
    return await ApprovalsPolicy().space(caller, app_id, external_id)


@router.put('/spaces/{external_id}/approvals', response_model=SpaceApprovals)
async def set_space_approvals(
    request: Request,
    app_id: str,
    body: SpaceApprovalsRequest,
    external_id: str = ExternalId,
    caller: ProducerCaller = Depends(require_producer),
) -> SpaceApprovals:
    """403 for a policy looser than the app's; null follows the app's again."""
    audit = RequestAudit.of(request)
    audit.record_regardless()
    view, space, was = await ApprovalsPolicy().set_space(caller, app_id, external_id, body.approvals)
    audit.set_target(target_type='app', target_id=app_id)
    audit.add_detail(
        SpaceApprovalsSetAudit(
            space_id=space.id,
            approvals=Change(was=was or 'app', now=body.approvals or 'app'),
        )
    )
    return view
