"""Usage budgets per organisation and model: its admins, or a super admin, see and set them."""

from fastapi import APIRouter, Depends, Request

from app.api.base_v1.schema.portal.model_budgets import ModelBudgetChange, ModelBudgetsResponse
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.portal.model_budget_settings import ModelBudgetSettings

router = APIRouter()


@router.get('/orgs/{org_id}/model-budgets', response_model=ModelBudgetsResponse)
async def get_budgets(authority: OrgAuthority = Depends(require_org_authority)) -> ModelBudgetsResponse:
    """Each budget with what was used of it in the day or month now running (UTC)."""
    return await ModelBudgetSettings().of(authority.org_id)


@router.patch('/orgs/{org_id}/model-budgets', response_model=ModelBudgetsResponse)
async def change_budget(
    request: Request, body: ModelBudgetChange, authority: OrgAuthority = Depends(require_org_authority)
) -> ModelBudgetsResponse:
    """Changes one model's budget for one period and leaves every other; a request past one is refused with 403."""
    settings = ModelBudgetSettings()
    audit = RequestAudit.of(request)
    audit.set_target(target_type='organization', target_id=authority.org_id)
    audit.add_detail(await settings.change(authority.org_id, body, by_user_id=authority.user_id))
    return await settings.of(authority.org_id)
