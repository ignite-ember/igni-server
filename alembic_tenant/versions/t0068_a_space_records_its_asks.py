"""A person's further space records the DocChain asks it raises

`docchain_ask_spaces`: each ask's slug, and the further space whose igni published it, so a decision on it wakes that
space (`docs/docchain-decisions.md`, SRV-6).

Revision ID: t0068_docchain_ask_spaces
Revises: t0067_spaces_meet_approvals
Create Date: 2026-12-29

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0068_docchain_ask_spaces'
down_revision: Union[str, Sequence[str], None] = 't0067_spaces_meet_approvals'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'docchain_ask_spaces',
        sa.Column('slug', sa.Text(), nullable=False),
        sa.Column('space_id', sa.Text(), nullable=False),
        sa.Column('recorded_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.PrimaryKeyConstraint('slug'),
    )
    op.create_index('idx_docchain_ask_spaces_space', 'docchain_ask_spaces', ['space_id'])
    op.create_index('idx_docchain_ask_spaces_recorded_at', 'docchain_ask_spaces', ['recorded_at'])


def downgrade() -> None:
    op.drop_index('idx_docchain_ask_spaces_recorded_at', table_name='docchain_ask_spaces')
    op.drop_index('idx_docchain_ask_spaces_space', table_name='docchain_ask_spaces')
    op.drop_table('docchain_ask_spaces')
