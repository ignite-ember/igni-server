"""A paid module's latest count of people against its licence band, as the module reported it.

The modules count their own actives (docs/licence-file.md, "The band");
igni server only keeps the last number each one reported, to show it.
"""

from datetime import date, datetime, timezone

from sqlalchemy import Boolean, Column, Date, Integer, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class LicenceSeatReport(Base):
    __tablename__ = 'licence_seat_reports'

    #: The licence's name for the module: `codeindex`, `artifacts`, `fleet`.
    module: Mapped[str] = Column(Text, primary_key=True)
    #: The people counted against the band in the licence's term.
    people: Mapped[int] = Column(Integer, nullable=False)
    #: The band the licence covers; null when it has none.
    band: Mapped[int | None] = Column(Integer, nullable=True)
    over_band: Mapped[bool] = Column(Boolean, nullable=False, default=False)
    grace_ends: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)
    term_start: Mapped[date | None] = Column(Date, nullable=True)
    #: The registered client that sent the report.
    client_id: Mapped[str] = Column(Text, nullable=False)
    reported_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
