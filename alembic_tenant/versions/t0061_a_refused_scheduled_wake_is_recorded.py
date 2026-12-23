"""A scheduled wake held back by the awake-time allowance is recorded

`vm_refused_wakes`: each scheduled wake Fleet did not make because the
organisation had used its month's awake time, once per producer and wake
time (`docs/service-identity.md` §12.7).

Revision ID: t0061_vm_refused_wakes
Revises: t0060_terminal_files
Create Date: 2026-12-23

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0061_vm_refused_wakes'
down_revision: Union[str, Sequence[str], None] = 't0060_terminal_files'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'vm_refused_wakes',
        sa.Column('producer_kind', sa.Text(), nullable=False),
        sa.Column('producer_id', sa.Text(), nullable=False),
        sa.Column('at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('event_id', sa.Text(), nullable=False),
        sa.Column('reason', sa.Text(), nullable=False),
        sa.Column('node', sa.Text(), nullable=True),
        sa.Column('message', sa.Text(), nullable=True),
        sa.Column('recorded_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('producer_kind', 'producer_id', 'at', name='pk_vm_refused_wakes'),
    )


def downgrade() -> None:
    op.drop_table('vm_refused_wakes')
