"""What one producer's VM used in one period of the usage history: sums and peaks of the sampled snapshots."""

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    PrimaryKeyConstraint,
    SmallInteger,
    Text,
    TIMESTAMP,
)
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class CloudVmUsage(Base):
    __tablename__ = 'cloud_vm_usage'
    __table_args__ = (
        PrimaryKeyConstraint(
            'resolution_s', 'bucket_start', 'org_id', 'producer_kind', 'producer_id', name='pk_cloud_vm_usage'
        ),
        Index('ix_cloud_vm_usage_org_period', 'org_id', 'resolution_s', 'bucket_start'),
    )

    resolution_s: Mapped[int] = Column(SmallInteger, nullable=False)
    bucket_start: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False)
    producer_kind: Mapped[str] = Column(Text, nullable=False)
    #: A person's user id, an app's client id or a space's id.
    producer_id: Mapped[str] = Column(Text, nullable=False)
    #: The node it was on when last sampled in the period.
    node_id: Mapped[str | None] = Column(Text, nullable=True)
    #: Snapshots that named this VM in the period.
    samples: Mapped[int] = Column(Integer, nullable=False)
    cpu_pct_sum: Mapped[float] = Column(Float, nullable=False)
    cpu_pct_max: Mapped[float] = Column(Float, nullable=False)
    memory_used_mib_sum: Mapped[int] = Column(BigInteger, nullable=False)
    memory_used_mib_max: Mapped[int] = Column(Integer, nullable=False)
    #: The memory it could grow to, as last sampled.
    memory_limit_mib: Mapped[int | None] = Column(Integer, nullable=True)
    #: Bytes a second, sums and peaks of the samples that reported them; null while none has (an older Fleet).
    network_in_bytes_per_s_sum: Mapped[float | None] = Column(Float, nullable=True)
    network_in_bytes_per_s_max: Mapped[float | None] = Column(Float, nullable=True)
    network_out_bytes_per_s_sum: Mapped[float | None] = Column(Float, nullable=True)
    network_out_bytes_per_s_max: Mapped[float | None] = Column(Float, nullable=True)
    disk_read_bytes_per_s_sum: Mapped[float | None] = Column(Float, nullable=True)
    disk_read_bytes_per_s_max: Mapped[float | None] = Column(Float, nullable=True)
    disk_write_bytes_per_s_sum: Mapped[float | None] = Column(Float, nullable=True)
    disk_write_bytes_per_s_max: Mapped[float | None] = Column(Float, nullable=True)
