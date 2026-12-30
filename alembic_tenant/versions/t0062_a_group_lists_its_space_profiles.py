"""A group lists the VM profiles its people may pick, and how many spaces they may keep

`org_group_vm_profiles`: the profiles, besides the group's own
(`org_groups.vm_profile_id`, its people's default space), that its people
may pick for a further space. `org_groups.max_spaces` counts the default
space and starts at 1, so no group gains a space until an admin raises it
(`docs/service-identity.md` §12.9).

Revision ID: t0062_space_profiles
Revises: t0061_vm_refused_wakes
Create Date: 2026-12-29

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0062_space_profiles'
down_revision: Union[str, Sequence[str], None] = 't0061_vm_refused_wakes'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('org_groups', sa.Column('max_spaces', sa.Integer(), server_default=sa.text('1'), nullable=False))
    op.create_check_constraint('ck_org_groups_max_spaces', 'org_groups', 'max_spaces BETWEEN 1 AND 20')
    op.create_table(
        'org_group_vm_profiles',
        sa.Column('group_id', sa.Text(), nullable=False),
        sa.Column('vm_profile_id', sa.Text(), nullable=False),
        sa.Column('created_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['group_id'], ['org_groups.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['vm_profile_id'], ['vm_profiles.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('group_id', 'vm_profile_id', name='pk_org_group_vm_profiles'),
    )
    op.create_index('idx_org_group_vm_profiles_profile', 'org_group_vm_profiles', ['vm_profile_id'])


def downgrade() -> None:
    op.drop_index('idx_org_group_vm_profiles_profile', table_name='org_group_vm_profiles')
    op.drop_table('org_group_vm_profiles')
    op.drop_constraint('ck_org_groups_max_spaces', 'org_groups', type_='check')
    op.drop_column('org_groups', 'max_spaces')
