"""The limits on an agent's turn: the super admin's caps, and an organisation's own.

`null` leaves the value to the level above: an organisation's to the
platform's, the platform's to igni's defaults. An organisation's may only
be tighter than the platform's.
"""

from datetime import datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, Column, ForeignKey, Integer, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class PlatformRunCaps(Base):
    __tablename__ = 'platform_run_caps'
    __table_args__ = (CheckConstraint('id = 1', name='ck_platform_run_caps_one_row'),)

    id: Mapped[int] = Column(Integer, primary_key=True, default=1)
    max_tool_calls: Mapped[int | None] = Column(Integer, nullable=True)
    max_turn_seconds: Mapped[int | None] = Column(Integer, nullable=True)
    max_turn_tokens: Mapped[int | None] = Column(Integer, nullable=True)
    detect_loops: Mapped[bool | None] = Column(Boolean, nullable=True)
    updated_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )


class OrgRunQuota(Base):
    __tablename__ = 'org_run_quotas'

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    max_tool_calls: Mapped[int | None] = Column(Integer, nullable=True)
    max_turn_seconds: Mapped[int | None] = Column(Integer, nullable=True)
    max_turn_tokens: Mapped[int | None] = Column(Integer, nullable=True)
    detect_loops: Mapped[bool | None] = Column(Boolean, nullable=True)
    updated_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
