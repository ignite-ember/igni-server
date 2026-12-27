"""A DocChain watch event igni server has acted on, in the organisation's own database.

DocChain sends each event at least once: a batch it did not hear answered is sent again, and a later batch may carry
an event again. Each event's `seq` is unique in its watch, so `(watch_id, seq)` is taken once
(`docs/docchain-decisions.md`). DocChain stops sending a batch after a day, so a row older than two is no use and is
cleared as new ones come.
"""

from datetime import datetime, timezone

from sqlalchemy import BigInteger, Column, func, Index, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class DocChainEventTaken(TenantBase):
    __tablename__ = 'docchain_events_taken'
    __table_args__ = (Index('idx_docchain_events_taken_at', 'taken_at'),)

    watch_id: Mapped[str] = Column(Text, primary_key=True)
    seq: Mapped[int] = Column(BigInteger, primary_key=True)
    taken_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )
