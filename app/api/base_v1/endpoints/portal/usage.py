"""Portal usage endpoints — server-side chat usage analytics."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.base_v1.schema.portal.usage import ModelUsageResponse, UsageResponse
from app.api.base_v1.schema.portal.user import PortalUser
from app.security.portal_auth import get_current_portal_user
from app.services.portal.usage_service import UsageService

router = APIRouter()


@router.get(
    '/usage',
    response_model=UsageResponse,
    status_code=status.HTTP_200_OK,
    description='Get aggregated chat usage data for charts',
)
async def get_usage(
    days: int = Query(30, ge=1, le=365),
    scope: Literal['personal', 'team'] = Query('personal'),
    current_user: PortalUser = Depends(get_current_portal_user),
) -> UsageResponse:
    """Return daily-aggregated chat usage.

    ``scope='personal'`` returns usage for the current user only.
    ``scope='team'`` returns the whole org and requires admin role —
    non-admins requesting team scope get a 403.
    """
    _team_needs_an_admin(scope, current_user)
    return await UsageService().get_usage(current_user, days=days, scope=scope)


@router.get(
    '/usage/models',
    response_model=ModelUsageResponse,
    status_code=status.HTTP_200_OK,
    description=(
        'The most-used models over the window: tokens and requests per model, and how much of each '
        "one's input the prompt cache served"
    ),
)
async def get_model_usage(
    days: int = Query(30, ge=1, le=365),
    scope: Literal['personal', 'team'] = Query('personal'),
    limit: int = Query(10, ge=1, le=50),
    model: str | None = Query(None, min_length=1, max_length=256, description='Only this model'),
    current_user: PortalUser = Depends(get_current_portal_user),
) -> ModelUsageResponse:
    """Tokens and requests per model, most tokens first; `team` needs an org admin, as on `/usage`."""
    _team_needs_an_admin(scope, current_user)
    return await UsageService().get_models(current_user, days=days, scope=scope, limit=limit, model=model)


def _team_needs_an_admin(scope: str, current_user: PortalUser) -> None:
    """Refuse team-wide numbers to anybody but an org admin."""
    if scope == 'team' and current_user.org_role != 'admin':
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail='Only org admins can view team-wide usage',
        )
