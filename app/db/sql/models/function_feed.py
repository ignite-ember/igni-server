"""The functions of every organisation as Fleet's feed last listed them, on the shared plane. Ids and times only."""

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, Column, Index, PrimaryKeyConstraint, Sequence, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base

#: The numbers the feed is ordered by; drawn only under the feed's lock.
FUNCTION_FEED_SEQ = Sequence('function_feed_seq', metadata=Base.metadata)


class FunctionFeedEntry(Base):
    __tablename__ = 'function_feed'
    __table_args__ = (
        PrimaryKeyConstraint('org_id', 'client_id', 'sha256', name='pk_function_feed'),
        Index('uq_function_feed_seq', 'seq', unique=True),
    )

    #: No foreign key: the row outlives a deleted organisation, so Fleet learns its functions are gone.
    org_id: Mapped[str] = Column(Text, nullable=False)
    client_id: Mapped[str] = Column(Text, nullable=False)
    sha256: Mapped[str] = Column(Text, nullable=False)
    seq: Mapped[int] = Column(BigInteger, nullable=False)
    #: Calls may start.
    active: Mapped[bool] = Column(Boolean, nullable=False)
    #: Deleted, or its organisation is: Fleet deletes what it prepared.
    removed: Mapped[bool] = Column(Boolean, nullable=False)
    uploaded_at: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    changed_at: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)


class FunctionFeedMark(Base):
    """A service whose registration or extension changed since the feed last looked."""

    __tablename__ = 'function_feed_marks'

    client_id: Mapped[str] = Column(Text, primary_key=True)
    n: Mapped[int] = Column(BigInteger, nullable=False)
