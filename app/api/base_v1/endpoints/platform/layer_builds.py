"""The gateway's report of a finished profile layer build; the latest per profile is kept."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.base_v1.schema.layer_build_ack import LayerBuildAck
from app.api.base_v1.schema.layer_build_report import LayerBuildReport
from app.security.platform_caller import PlatformCaller, require_platform
from app.services.cloud.layer_builds import LayerBuilds

router = APIRouter()


@router.put('/layer-builds/{layer_id}', response_model=LayerBuildAck)
async def report_layer_build(
    layer_id: str, report: LayerBuildReport, _caller: PlatformCaller = Depends(require_platform)
) -> LayerBuildAck:
    """Keep the report unless one made at the same moment or later is held (`recorded: false`)."""
    if report.layer_id != layer_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail='The path and the report name different layers'
        )
    return await LayerBuilds().report(report)
