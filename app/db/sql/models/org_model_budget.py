"""What an organisation allows itself of one model in a calendar day or month, set by its admins or a super admin."""

from datetime import datetime, timezone

from sqlalchemy import BigInteger, CheckConstraint, Column, ForeignKey, Integer, Text, text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class OrgModelBudget(Base):
    __tablename__ = 'org_model_budgets'
    __table_args__ = (
        CheckConstraint("period IN ('day', 'month')", name='ck_org_model_budgets_period'),
        CheckConstraint('max_tokens IS NOT NULL OR max_requests IS NOT NULL', name='ck_org_model_budgets_has_a_limit'),
        CheckConstraint(
            '(max_tokens IS NULL OR max_tokens >= 0) AND (max_requests IS NULL OR max_requests >= 0)',
            name='ck_org_model_budgets_not_negative',
        ),
    )

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    model: Mapped[str] = Column(Text, primary_key=True)
    period: Mapped[str] = Column(Text, primary_key=True)
    max_tokens: Mapped[int | None] = Column(BigInteger, nullable=True)
    """Input plus output tokens; null counts none."""
    max_requests: Mapped[int | None] = Column(Integer, nullable=True)
    """Requests; null counts none."""
    updated_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=text('now()'),
    )
