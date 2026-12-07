"""How many workspaces may run at once: the server's defaults and each organisation's own (`null` inherits)."""

from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    ForeignKey,
    func,
    Integer,
    SmallInteger,
    Text,
    text,
    TIMESTAMP,
)
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class PlatformCapacityCaps(Base):
    __tablename__ = 'platform_capacity_caps'
    __table_args__ = (
        CheckConstraint('id = 1', name='ck_platform_capacity_caps_one_row'),
        CheckConstraint('max_running BETWEEN 1 AND 100000', name='ck_platform_capacity_caps_max_running'),
        CheckConstraint('default_priority BETWEEN 1 AND 9', name='ck_platform_capacity_caps_priority'),
        CheckConstraint('max_wait_s BETWEEN 60 AND 3600', name='ck_platform_capacity_caps_max_wait_s'),
        CheckConstraint('aging_step_s BETWEEN 10 AND 600', name='ck_platform_capacity_caps_aging_step_s'),
        CheckConstraint('revision >= 1', name='ck_platform_capacity_caps_revision'),
    )

    id: Mapped[int] = Column(Integer, primary_key=True, default=1, server_default=text('1'))
    max_running: Mapped[int | None] = Column(Integer, nullable=True)
    count_people: Mapped[bool] = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    default_priority: Mapped[int] = Column(SmallInteger, nullable=False, default=5, server_default=text('5'))
    max_wait_s: Mapped[int] = Column(Integer, nullable=False, default=900, server_default=text('900'))
    aging_step_s: Mapped[int] = Column(Integer, nullable=False, default=60, server_default=text('60'))
    revision: Mapped[int] = Column(BigInteger, nullable=False, default=1, server_default=text('1'))
    """Bumped by every capacity write; the gateway polls by it."""
    updated_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )


class OrgCapacityQuota(Base):
    __tablename__ = 'org_capacity_quotas'
    __table_args__ = (
        CheckConstraint('max_running BETWEEN 1 AND 100000', name='ck_org_capacity_quotas_max_running'),
        CheckConstraint('own_max_running BETWEEN 1 AND 100000', name='ck_org_capacity_quotas_own_max_running'),
        CheckConstraint('priority BETWEEN 1 AND 9', name='ck_org_capacity_quotas_priority'),
        CheckConstraint('app_priority_min BETWEEN 1 AND 9', name='ck_org_capacity_quotas_app_priority_min'),
        CheckConstraint('app_priority_max BETWEEN 1 AND 9', name='ck_org_capacity_quotas_app_priority_max'),
        CheckConstraint(
            '(app_priority_min IS NULL) = (app_priority_max IS NULL)', name='ck_org_capacity_quotas_app_range_whole'
        ),
        CheckConstraint('app_priority_min <= app_priority_max', name='ck_org_capacity_quotas_app_range_order'),
        CheckConstraint('max_wait_s BETWEEN 60 AND 3600', name='ck_org_capacity_quotas_max_wait_s'),
    )

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    max_running: Mapped[int | None] = Column(Integer, nullable=True)
    """The ceiling, set by a super admin."""
    own_max_running: Mapped[int | None] = Column(Integer, nullable=True)
    """The organisation's own limit, set by its admins under the ceiling."""
    count_people: Mapped[bool | None] = Column(Boolean, nullable=True)
    priority: Mapped[int | None] = Column(SmallInteger, nullable=True)
    app_priority_min: Mapped[int | None] = Column(SmallInteger, nullable=True)
    app_priority_max: Mapped[int | None] = Column(SmallInteger, nullable=True)
    max_wait_s: Mapped[int | None] = Column(Integer, nullable=True)
    updated_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )
