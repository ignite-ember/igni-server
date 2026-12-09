"""VmProfileBuild model: the latest layer build the gateway reported for one profile."""

from datetime import datetime, timezone

from sqlalchemy import Column, ForeignKey, func, Text, TIMESTAMP
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class VmProfileBuild(TenantBase):
    """One row per profile: its last build, replaced only by a report made later."""

    __tablename__ = 'vm_profile_builds'

    profile_id: Mapped[str] = Column(Text, ForeignKey('vm_profiles.id', ondelete='CASCADE'), primary_key=True)
    layer_id: Mapped[str] = Column(Text, nullable=False)
    packages_version: Mapped[str] = Column(Text, nullable=False)
    state: Mapped[str] = Column(Text, nullable=False)
    at: Mapped[datetime] = Column(TIMESTAMP(timezone=True), nullable=False)
    node: Mapped[str | None] = Column(Text, nullable=True)
    refused: Mapped[str | None] = Column(Text, nullable=True)
    dropped: Mapped[list[str]] = Column(JSONB, nullable=False, default=list)
    privileged_paths: Mapped[list[str]] = Column(JSONB, nullable=False, default=list)
    needs_privileged: Mapped[list[dict[str, str | None]]] = Column(JSONB, nullable=False, default=list)
    reason: Mapped[str | None] = Column(Text, nullable=True)
    started_at: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)
    step: Mapped[str | None] = Column(Text, nullable=True)
    received_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )
