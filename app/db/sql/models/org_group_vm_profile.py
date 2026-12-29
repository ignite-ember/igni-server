"""OrgGroupVmProfile model — a VM profile a group's people may pick for a further space.

Besides the group's own profile (`OrgGroup.vm_profile_id`), on which
each of its people's default space runs, a group lists the profiles they
may pick when they make another space, up to `OrgGroup.max_spaces`
(`docs/service-identity.md` §12.9). A profile taken off the list takes no
new space; deleting the group or the profile deletes the row.
"""

from datetime import datetime, timezone

from sqlalchemy import Column, ForeignKey, func, Index, PrimaryKeyConstraint, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class OrgGroupVmProfile(TenantBase):
    __tablename__ = 'org_group_vm_profiles'
    __table_args__ = (
        PrimaryKeyConstraint('group_id', 'vm_profile_id', name='pk_org_group_vm_profiles'),
        Index('idx_org_group_vm_profiles_profile', 'vm_profile_id'),
    )

    group_id: Mapped[str] = Column(Text, ForeignKey('org_groups.id', ondelete='CASCADE'), nullable=False)
    vm_profile_id: Mapped[str] = Column(Text, ForeignKey('vm_profiles.id', ondelete='CASCADE'), nullable=False)
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )
