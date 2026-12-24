"""An organisation's cloud as it is used: awake time this month, what each VM is doing now, and the VMs lost.

For that organisation's admins and super admins. Awake time is shown
against the quota and never enforced.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.base_v1.schema.awake_time import OrgAwakeTime
from app.api.base_v1.schema.cloud_live import OrgCloudLive
from app.api.base_v1.schema.vm_events import VmEventList
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.cloud.awake_time import AwakeTime
from app.services.cloud.awake_time_errors import AwakeReportInvalid
from app.services.cloud.cloud_live import CloudLive
from app.services.cloud.vm_killed_events import VmKilledEvents
from app.services.cloud.vm_refused_wakes import VmRefusedWakes

router = APIRouter()


@router.get('/orgs/{org_id}/awake-time', response_model=OrgAwakeTime)
async def get_awake_time(
    month: str | None = Query(None, pattern=r'^\d{4}-\d{2}$', description='YYYY-MM, UTC; this month when absent'),
    authority: OrgAuthority = Depends(require_org_authority),
) -> OrgAwakeTime:
    try:
        return await AwakeTime().month(authority.org_id, month=month, today=datetime.now(timezone.utc).date())
    except AwakeReportInvalid as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.get('/orgs/{org_id}/cloud-live', response_model=OrgCloudLive)
async def get_cloud_live(authority: OrgAuthority = Depends(require_org_authority)) -> OrgCloudLive:
    """Every producer, awake or asleep; the nodes only for a super admin."""
    return await CloudLive().for_org(
        authority.org_id, with_nodes=authority.is_super_admin, now=datetime.now(timezone.utc)
    )


@router.get('/orgs/{org_id}/vm-events', response_model=VmEventList)
async def get_vm_events(authority: OrgAuthority = Depends(require_org_authority)) -> VmEventList:
    """The VMs Fleet lost without saving them and the scheduled wakes it held back in the last 30 days, newest first."""
    now = datetime.now(timezone.utc)
    return VmEventList(
        events=await VmKilledEvents().for_org(authority.org_id, now=now),
        refused_wakes=await VmRefusedWakes().for_org(authority.org_id, now=now),
    )
