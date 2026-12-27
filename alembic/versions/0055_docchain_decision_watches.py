"""DocChain decision watches

`docchain_decision_watches`: the watch igni server keeps in each organisation's DocChain on its agents' asks, found
by the watch's id when DocChain's webhook calls, with its signing secret sealed (`docs/docchain-decisions.md`).

Revision ID: 0055_docchain_decisions
Revises: 0054_awake_enforced
Create Date: 2026-12-27

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0055_docchain_decisions'
down_revision: Union[str, Sequence[str], None] = '0054_awake_enforced'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'docchain_decision_watches',
        sa.Column('org_id', sa.Text(), nullable=False),
        sa.Column('watch_id', sa.Text(), nullable=False),
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('secret_sealed', sa.Text(), nullable=False),
        sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('org_id'),
        sa.UniqueConstraint('watch_id'),
    )


def downgrade() -> None:
    op.drop_table('docchain_decision_watches')
