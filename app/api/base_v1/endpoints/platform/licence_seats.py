"""A paid module's count of people against its licence band, sent to igni server to be shown.

The modules count their own actives and enforce their own band
(docs/licence-file.md, "The band"); igni server keeps the last number each
reported, for the portal. Fleet's gateway reports with its `platform`
token; CodeIndex and Artifacts with their `service` (or `app`) token.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.base_v1.schema.licence_seats import LicenceSeatReport, LicenceSeatReportBody
from app.security.registered_caller import RegisteredCaller, require_registered_client
from app.services.deployment_licence.seat_report_errors import WrongReporter
from app.services.deployment_licence.seat_reports import SeatReports

router = APIRouter()


@router.put('/licence/seats', response_model=LicenceSeatReport)
async def report_seats(
    body: LicenceSeatReportBody, caller: RegisteredCaller = Depends(require_registered_client)
) -> LicenceSeatReport:
    """Replace the module's last count; 403 when the caller is not the kind that reports for it."""
    try:
        return await SeatReports().report(body, caller)
    except WrongReporter as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
