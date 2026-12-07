"""`/v1/apps/{app_id}/approvals`: how the tool calls in an app's VMs are approved.

The app's own token only: it reads the policy an org admin set on it
(igni-core `docs/design/sandbox-approvals.md`).
"""

from fastapi import APIRouter, Depends

from app.api.base_v1.schema.approvals import AppApprovals
from app.security.producer import ProducerCaller, require_producer
from app.services.cloud.approvals_policy import ApprovalsPolicy

router = APIRouter(prefix='/apps/{app_id}')


@router.get('/approvals', response_model=AppApprovals)
async def app_approvals(app_id: str, caller: ProducerCaller = Depends(require_producer)) -> AppApprovals:
    """The app's approvals policy, which its org admin sets on the app's page."""
    return await ApprovalsPolicy().app(caller, app_id)
