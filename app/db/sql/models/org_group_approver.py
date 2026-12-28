"""OrgGroupApprover model — somebody who decides the asks of a group's people.

The rest of a group's approval settings is one JSON column on the group
(`org_groups.approvals`). Who approves is a table of its own because it
names people: an account that is erased takes its rows with it
(`GroupTransaction.forget_member`), and a subject-access export finds
every group a person decides for (`docs/group-approvals.md`).
"""

from datetime import datetime, timezone
import uuid

from sqlalchemy import Column, ForeignKey, func, Index, Text, TIMESTAMP, UniqueConstraint
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class OrgGroupApprover(TenantBase):
    __tablename__ = 'org_group_approvers'
    __table_args__ = (
        Index('idx_org_group_approvers_user', 'user_id'),
        UniqueConstraint('group_id', 'user_id', name='uq_org_group_approvers_group_user'),
    )

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))
    group_id: Mapped[str] = Column(Text, ForeignKey('org_groups.id', ondelete='CASCADE'), nullable=False)
    #: Who decides. Users are on the shared plane, a different database, so no foreign key.
    user_id: Mapped[str] = Column(Text, nullable=False)
    #: Who named them. Nullable and never a foreign key: the row has to
    #: outlive the admin who made it, as `org_group_members` does.
    added_by_user_id: Mapped[str | None] = Column(Text, nullable=True)
    added_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )
