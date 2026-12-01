"""The paid modules' counts against their bands: kept as each reports it, shown to the super admin.

igni server neither counts nor enforces (docs/licence-file.md, "The band"):
each module counts its own actives and sends the number here.
"""

from __future__ import annotations

from app.api.base_v1.schema.licence_seats import LicenceSeatReport, LicenceSeatReportBody, LicenceSeatsResponse
from app.db.sql.licence_seat_reports import LicenceSeatReportsDB
from app.db.sql.models.licence_seat_report import LicenceSeatReport as LicenceSeatReportRow
from app.security.registered_caller import RegisteredCaller
from app.services.deployment_licence.seat_report_errors import WrongReporter

#: Which kind of client may report for which module: Fleet's gateway is a platform client, the modules are services.
_REPORTERS = {'fleet': {'platform'}, 'codeindex': {'service', 'app'}, 'artifacts': {'service', 'app'}}


class SeatReports:
    """The last count each module reported."""

    def __init__(self, *, db: LicenceSeatReportsDB | None = None) -> None:
        self._db = db or LicenceSeatReportsDB()

    async def report(self, body: LicenceSeatReportBody, caller: RegisteredCaller) -> LicenceSeatReport:
        """Keep the module's count, replacing its last; refused when the caller is not that kind of client."""
        if caller.kind not in _REPORTERS[body.module]:
            raise WrongReporter(f'a {caller.kind} client does not report for {body.module}')
        row = await self._db.put(LicenceSeatReportRow(**body.model_dump(), client_id=caller.client_id))
        return self._shown(row)

    async def all(self) -> LicenceSeatsResponse:
        return LicenceSeatsResponse(modules=[self._shown(row) for row in await self._db.all()])

    @staticmethod
    def _shown(row: LicenceSeatReportRow) -> LicenceSeatReport:
        return LicenceSeatReport(
            module=row.module,  # type: ignore[arg-type]
            people=row.people,
            band=row.band,
            over_band=row.over_band,
            grace_ends=row.grace_ends,
            term_start=row.term_start,
            client_id=row.client_id,
            reported_at=row.reported_at,
        )
