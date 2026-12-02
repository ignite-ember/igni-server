"""Usage budgets per organisation and model: the super admin sets them, the organisation's admins see them."""

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.api.base_v1.schema.portal.model_budgets import ModelBudgetsBody, ModelBudgetsResponse
from app.api.base_v1.schema.portal.user import PortalAccount
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.security.super_admin import require_super_admin
from app.services.portal.model_budget_settings import ModelBudgetSettings
from app.services.portal.org_errors import OrgNotFound

router = APIRouter()


@router.get('/orgs/{org_id}/model-budgets', response_model=ModelBudgetsResponse)
async def get_budgets(authority: OrgAuthority = Depends(require_org_authority)) -> ModelBudgetsResponse:
    """Each budget with what was used of it in the day or month now running (UTC)."""
    return await ModelBudgetSettings().of(authority.org_id)


@router.put('/orgs/{org_id}/model-budgets', response_model=ModelBudgetsResponse)
async def set_budgets(
    request: Request, org_id: str, body: ModelBudgetsBody, admin: PortalAccount = Depends(require_super_admin)
) -> ModelBudgetsResponse:
    """The organisation's budgets become exactly these; a request past one is refused with 403 until it resets."""
    RequestAudit.of(request).set_target(target_type='organization', target_id=org_id)
    RequestAudit.of(request).add_detail(ModelBudgetSettings.audit(body))
    try:
        return await ModelBudgetSettings().replace(org_id, body, by_user_id=admin.user_id)
    except OrgNotFound as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
