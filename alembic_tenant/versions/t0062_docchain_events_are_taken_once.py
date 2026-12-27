"""DocChain events are taken once

`docchain_events_taken`: each DocChain watch event igni server acted on, by its watch and `seq`, so an event sent
again is dropped (`docs/docchain-decisions.md`).

Revision ID: t0062_docchain_events_taken
Revises: t0061_vm_refused_wakes
Create Date: 2026-12-27

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0062_docchain_events_taken'
down_revision: Union[str, Sequence[str], None] = 't0061_vm_refused_wakes'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'docchain_events_taken',
        sa.Column('watch_id', sa.Text(), nullable=False),
        sa.Column('seq', sa.BigInteger(), nullable=False),
        sa.Column('taken_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.PrimaryKeyConstraint('watch_id', 'seq'),
    )
    op.create_index('idx_docchain_events_taken_at', 'docchain_events_taken', ['taken_at'])


def downgrade() -> None:
    op.drop_index('idx_docchain_events_taken_at', table_name='docchain_events_taken')
    op.drop_table('docchain_events_taken')
