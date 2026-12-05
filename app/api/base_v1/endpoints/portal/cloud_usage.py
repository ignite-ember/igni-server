"""An organisation's cloud over time: each VM's CPU and memory, and the nodes for a super admin.

For that organisation's admins and super admins, like the live view.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.base_v1.schema.cloud_usage import CloudUsageHistory
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.cloud.cloud_usage import CloudUsage
from app.services.cloud.cloud_usage_errors import UsageRangeInvalid

router = APIRouter()


@router.get('/orgs/{org_id}/cloud-usage', response_model=CloudUsageHistory)
async def get_cloud_usage(
    start: datetime | None = Query(None, alias='from', description='ISO 8601; 24 hours before `to` when absent'),
    end: datetime | None = Query(None, alias='to', description='ISO 8601; now when absent'),
    step: int | None = Query(None, description='Seconds per point; chosen for about 360 points when absent'),
    authority: OrgAuthority = Depends(require_org_authority),
) -> CloudUsageHistory:
    """The organisation's VMs per step of the range; the nodes only for a super admin."""
    usage = CloudUsage()
    try:
        window = usage.window(start=start, end=end, step_s=step, now=datetime.now(timezone.utc))
    except UsageRangeInvalid as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    return await usage.for_org(authority.org_id, window=window, with_nodes=authority.is_super_admin)
