"""Awake VM time, reported by the Fleet gateway one interval at a time.

Each interval is counted once per reporting client, however often it is
sent. An organisation whose month's allowance this reaches is listed by
`GET /v1/platform/awake-refused`, and the gateway refuses its new wakes
(`docs/design/awake-quota-enforcement.md`).
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.base_v1.schema.awake_time import AwakeRefused, AwakeTimeReportAck, AwakeTimeReportBody
from app.db.sql.awake_time import AwakeOverlap
from app.security.platform_caller import PlatformCaller, require_platform
from app.services.cloud.awake_allowance import AwakeAllowance
from app.services.cloud.awake_time import AwakeTime
from app.services.cloud.awake_time_errors import AwakeReportInvalid

router = APIRouter()


@router.post('/awake-time', response_model=AwakeTimeReportAck)
async def report_awake_time(
    body: AwakeTimeReportBody, caller: PlatformCaller = Depends(require_platform)
) -> AwakeTimeReportAck:
    """Count the interval once: the same interval again is `recorded: false`; an overlapping one is 409."""
    try:
        return await AwakeTime().report(body, client_id=caller.client_id, now=datetime.now(timezone.utc))
    except AwakeReportInvalid as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except AwakeOverlap as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get('/awake-refused', response_model=AwakeRefused)
async def awake_refused(_caller: PlatformCaller = Depends(require_platform)) -> AwakeRefused:
    """The organisations whose awake allowance for the current UTC month is used up: refuse their new wakes."""
    today = datetime.now(timezone.utc).date()
    return AwakeRefused(month=AwakeAllowance.month_of(today), org_ids=await AwakeAllowance().refused(today=today))
