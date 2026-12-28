"""A group's approval settings

`org_groups.approvals`: a group's tier rules, signing tier and DocChain project, as JSON; `org_group_approvers`: who
decides its people's asks (`docs/group-approvals.md`).

Revision ID: t0063_group_approvals
Revises: t0062_docchain_events_taken
Create Date: 2026-12-28

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0063_group_approvals'
down_revision: Union[str, Sequence[str], None] = 't0062_docchain_events_taken'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('org_groups', sa.Column('approvals', sa.Text(), nullable=True))
    op.create_table(
        'org_group_approvers',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('group_id', sa.Text(), nullable=False),
        sa.Column('user_id', sa.Text(), nullable=False),
        sa.Column('added_by_user_id', sa.Text(), nullable=True),
        sa.Column('added_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['group_id'], ['org_groups.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('group_id', 'user_id', name='uq_org_group_approvers_group_user'),
    )
    op.create_index('idx_org_group_approvers_user', 'org_group_approvers', ['user_id'])


def downgrade() -> None:
    op.drop_index('idx_org_group_approvers_user', table_name='org_group_approvers')
    op.drop_table('org_group_approvers')
    op.drop_column('org_groups', 'approvals')
