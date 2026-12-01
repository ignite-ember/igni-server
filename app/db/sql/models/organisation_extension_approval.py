"""An organisation's own approval of an extension the super admin made available."""

from datetime import datetime, timezone

from sqlalchemy import CheckConstraint, Column, ForeignKey, Index, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base

#: The organisation lets the extension act there.
ORG_APPROVED = 'approved'
#: The organisation took its approval back; kept so erasure still reaches what the service holds.
ORG_REVOKED = 'revoked'


class OrganisationExtensionApproval(Base):
    __tablename__ = 'organisation_extension_approvals'
    __table_args__ = (
        Index('idx_organisation_extension_approvals_client', 'client_id'),
        CheckConstraint("state IN ('approved', 'revoked')", name='ck_organisation_extension_approvals_state'),
    )

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    client_id: Mapped[str] = Column(
        Text, ForeignKey('registered_clients.client_id', ondelete='CASCADE'), primary_key=True
    )
    state: Mapped[str] = Column(Text, nullable=False, default=ORG_APPROVED)
    decided_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    """When the organisation last approved or revoked it."""
    decided_by_user_id: Mapped[str | None] = Column(
        Text, ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True
    )
    """The admin who decided; null for the migration's carried-over approvals."""
