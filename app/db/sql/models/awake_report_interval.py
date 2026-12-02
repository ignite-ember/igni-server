"""An interval of awake time a platform client has already reported: what makes a report idempotent."""

from datetime import datetime, timezone

from sqlalchemy import Column, PrimaryKeyConstraint, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class AwakeReportInterval(Base):
    __tablename__ = 'awake_report_intervals'
    __table_args__ = (PrimaryKeyConstraint('client_id', 'interval_start', name='pk_awake_report_intervals'),)

    client_id: Mapped[str] = Column(Text, nullable=False)
    interval_start: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    interval_end: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    recorded_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
