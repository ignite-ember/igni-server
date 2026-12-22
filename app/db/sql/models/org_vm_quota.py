"""An organisation's quota of time its producers' VMs spend awake, and the server's default for it.

The super admin's ceiling (or the server's default when there is none),
lowered by the organisation's own allowance. When the month's awake time
reaches it, the gateway refuses new wakes until the next month
(`docs/design/awake-quota-enforcement.md`).
"""

from datetime import datetime, timezone

from sqlalchemy import BigInteger, CheckConstraint, Column, ForeignKey, Integer, Text, text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class OrgVmQuota(Base):
    __tablename__ = 'org_vm_quotas'

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    #: The super admin's ceiling: VM-seconds awake per calendar month, summed over the
    #: organisation's producers; null is the server's default.
    awake_vm_seconds_per_month: Mapped[int | None] = Column(BigInteger, nullable=True)
    #: The organisation's own allowance, at most the ceiling; null is the ceiling.
    own_awake_vm_seconds_per_month: Mapped[int | None] = Column(BigInteger, nullable=True)
    #: `YYYY-MM` (UTC) when that month's allowance was reached; new wakes are refused while it is the current month.
    exhausted_month: Mapped[str | None] = Column(Text, nullable=True)
    updated_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )


class PlatformAwakeAllowance(Base):
    """The server's default awake allowance for an organisation the super admin set none for."""

    __tablename__ = 'platform_awake_allowance'
    __table_args__ = (CheckConstraint('id = 1', name='ck_platform_awake_allowance_one_row'),)

    id: Mapped[int] = Column(Integer, primary_key=True, default=1, server_default=text('1'))
    #: VM-seconds per calendar month; null is unlimited.
    awake_vm_seconds_per_month: Mapped[int | None] = Column(BigInteger, nullable=True)
    #: Who set it is in the deployment's audit trail.
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
