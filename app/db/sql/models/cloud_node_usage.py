"""What one node held in one period of the usage history: sums and peaks of the sampled snapshots."""

from datetime import datetime

from sqlalchemy import BigInteger, Column, Integer, PrimaryKeyConstraint, SmallInteger, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class CloudNodeUsage(Base):
    __tablename__ = 'cloud_node_usage'
    __table_args__ = (PrimaryKeyConstraint('resolution_s', 'bucket_start', 'node_id', name='pk_cloud_node_usage'),)

    resolution_s: Mapped[int] = Column(SmallInteger, nullable=False)
    bucket_start: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    node_id: Mapped[str] = Column(Text, nullable=False)
    samples: Mapped[int] = Column(Integer, nullable=False)
    vms_sum: Mapped[int] = Column(BigInteger, nullable=False)
    vms_max: Mapped[int] = Column(Integer, nullable=False)
    memory_used_mib_sum: Mapped[int] = Column(BigInteger, nullable=False)
    memory_used_mib_max: Mapped[int] = Column(Integer, nullable=False)
    #: The node's memory capacity, the largest sampled in the period.
    memory_capacity_mib: Mapped[int | None] = Column(Integer, nullable=True)
