"""A paid module's count of people against its licence band: what it reports and what the portal reads."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

#: The modules that report a count: the ones sold in bands of people that run code of their own.
ReportingModule = Literal['codeindex', 'artifacts', 'fleet']


class LicenceSeatReportBody(BaseModel):
    """What a module sends: its count against the band in the licence's term."""

    module: ReportingModule
    people: int = Field(ge=0)
    #: The band the licence covers; null when it has none.
    band: int | None = Field(default=None, ge=0)
    over_band: bool = False
    grace_ends: datetime | None = None
    term_start: date | None = None


class LicenceSeatReport(LicenceSeatReportBody):
    """A module's last report, with who sent it and when."""

    client_id: str
    reported_at: datetime


class LicenceSeatsResponse(BaseModel):
    """Every module that has reported; a module absent here has not reported yet."""

    modules: list[LicenceSeatReport]
