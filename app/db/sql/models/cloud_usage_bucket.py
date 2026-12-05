"""One period of the cloud's usage history: how many live snapshots were sampled into it.

A VM's or a node's average over the period is its sum divided by this
count, so a VM awake for one minute of fifteen averages a fifteenth of
what it used. Periods are a minute (`resolution_s` 60) or fifteen minutes (900).
"""

from datetime import datetime

from sqlalchemy import Column, Integer, PrimaryKeyConstraint, SmallInteger, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class CloudUsageBucket(Base):
    __tablename__ = 'cloud_usage_buckets'
    __table_args__ = (PrimaryKeyConstraint('resolution_s', 'bucket_start', name='pk_cloud_usage_buckets'),)

    resolution_s: Mapped[int] = Column(SmallInteger, nullable=False)
    bucket_start: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    #: Snapshots sampled into the period: at most one a minute.
    samples: Mapped[int] = Column(Integer, nullable=False)
