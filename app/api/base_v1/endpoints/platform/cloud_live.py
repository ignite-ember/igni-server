"""The gateway's live snapshot of the VMs that are awake, every few seconds; the newest replaces the last."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.base_v1.schema.cloud_live import CloudLiveAck, CloudLiveReport
from app.security.platform_caller import PlatformCaller, require_platform
from app.services.cloud.cloud_live import CloudLive

router = APIRouter()


@router.put('/cloud-live', response_model=CloudLiveAck)
async def report_cloud_live(
    snapshot: CloudLiveReport, _caller: PlatformCaller = Depends(require_platform)
) -> CloudLiveAck:
    """Keep the snapshot unless the one held is as new or newer (`recorded: false`)."""
    return await CloudLive().report(snapshot)
