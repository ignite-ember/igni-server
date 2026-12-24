"""VmRefusedWake model — a scheduled wake Fleet did not make, the awake-time allowance being used up.

One row per producer and wake time: a node agent that restarts reports the
same wake again under a new event id, and that changes nothing
(`docs/service-identity.md` §12.7).
"""

from datetime import datetime, timezone

from sqlalchemy import Column, PrimaryKeyConstraint, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class VmRefusedWake(TenantBase):
    __tablename__ = 'vm_refused_wakes'
    __table_args__ = (PrimaryKeyConstraint('producer_kind', 'producer_id', 'at', name='pk_vm_refused_wakes'),)

    producer_kind: Mapped[str] = Column(Text, nullable=False)
    producer_id: Mapped[str] = Column(Text, nullable=False)
    #: The wake time that was not made.
    at: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    #: Fleet's id of the first report of it.
    event_id: Mapped[str] = Column(Text, nullable=False)
    #: `awake_quota`: the organisation had used its month's awake time.
    reason: Mapped[str] = Column(Text, nullable=False)
    node: Mapped[str | None] = Column(Text, nullable=True)
    #: Fleet's own sentence, for operators.
    message: Mapped[str | None] = Column(Text, nullable=True)
    recorded_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
