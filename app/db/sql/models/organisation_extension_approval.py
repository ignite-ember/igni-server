"""An organisation's own approval of an extension the server offers it, in that organisation's own database.

A row is a decision: `approved` (enabled here) or `revoked`. No row means the
organisation never decided — the extension is offered, new and not enabled.
Rows are kept on revocation, so a service the organisation once let in is still
told to erase. `client_id` names a `registered_clients` row in the shared plane,
so nothing cascades between them.
"""

from datetime import datetime, timezone

from sqlalchemy import CheckConstraint, Column, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase

#: The organisation lets the extension act there.
ORG_APPROVED = 'approved'
#: The organisation took its approval back; kept so erasure still reaches what the service holds.
ORG_REVOKED = 'revoked'


class OrganisationExtensionApproval(TenantBase):
    __tablename__ = 'organisation_extension_approvals'
    __table_args__ = (
        CheckConstraint("state IN ('approved', 'revoked')", name='ck_organisation_extension_approvals_state'),
    )

    client_id: Mapped[str] = Column(Text, primary_key=True)
    state: Mapped[str] = Column(Text, nullable=False, default=ORG_APPROVED)
    decided_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    """When the organisation last approved or revoked it."""
    decided_by_user_id: Mapped[str | None] = Column(Text, nullable=True)
    """The admin who decided; null for carried-over approvals and once that admin's account is gone."""
