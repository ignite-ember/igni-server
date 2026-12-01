"""The time an organisation's producers' VMs spent awake on one UTC day, as the Fleet gateway reported it.

Reported, never enforced: the quota in `org_vm_quotas` is shown beside it.
"""

from datetime import date, datetime, timezone

from sqlalchemy import BigInteger, Column, Date, ForeignKey, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class OrgAwakeDay(Base):
    __tablename__ = 'org_awake_days'

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    day: Mapped[date] = Column(Date, primary_key=True)
    #: VM-seconds awake that day, summed over the organisation's producers.
    awake_vm_seconds: Mapped[int] = Column(BigInteger, nullable=False, default=0)
    #: The last report that added to the day.
    reported_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
