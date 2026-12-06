"""VmKilledEvent model — a cloud VM lost without being saved, as Fleet reported it.

Its node agent was killed (out of memory, a crash, a restart of the
server it runs on) or its VM process exited. One row per event id: a
repeat from the gateway changes nothing (`docs/service-identity.md`
§12.6).
"""

from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, Index, Integer, PrimaryKeyConstraint, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class VmKilledEvent(TenantBase):
    __tablename__ = 'vm_killed_events'
    __table_args__ = (
        PrimaryKeyConstraint('event_id', name='pk_vm_killed_events'),
        Index('ix_vm_killed_events_producer_at', 'producer_kind', 'producer_id', 'at'),
    )

    event_id: Mapped[str] = Column(Text, nullable=False)
    producer_kind: Mapped[str] = Column(Text, nullable=False)
    producer_id: Mapped[str] = Column(Text, nullable=False)
    #: The producer's life the VM belonged to, when Fleet named it.
    incarnation: Mapped[str | None] = Column(Text, nullable=True)
    at: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    #: `oom`, `agent_restart`, `agent_stop`, `node_restart` or `firecracker_exit`.
    reason: Mapped[str] = Column(Text, nullable=False)
    #: Whose process the out-of-memory killer took: `node_agent`, `vm` or `vm_limit` (its own limit).
    oom: Mapped[str | None] = Column(Text, nullable=True)
    exit_code: Mapped[int | None] = Column(Integer, nullable=True)
    signal: Mapped[int | None] = Column(Integer, nullable=True)
    #: `clean_boot` (files kept, processes lost) or `snapshot` (nothing lost).
    next_start: Mapped[str] = Column(Text, nullable=False)
    processes_lost: Mapped[bool] = Column(Boolean, nullable=False)
    node: Mapped[str | None] = Column(Text, nullable=True)
    #: Fleet's own sentence, for operators.
    message: Mapped[str | None] = Column(Text, nullable=True)
    recorded_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
