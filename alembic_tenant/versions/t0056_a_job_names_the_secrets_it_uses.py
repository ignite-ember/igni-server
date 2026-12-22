"""A job names the secrets it uses

`secret_uses`: each scheduled task and workflow in a cloud VM that limits
its runs to named secrets, with those names (never values), as igni in the
VM reports them for its producer. The portal shows them beside each secret.

Revision ID: t0056_secret_uses
Revises: t0055_audit_chain
Create Date: 2026-12-22

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0056_secret_uses'
down_revision: Union[str, Sequence[str], None] = 't0055_audit_chain'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'secret_uses',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('producer_kind', sa.Text(), nullable=False),
        sa.Column('producer_id', sa.Text(), nullable=False),
        sa.Column('producer_name', sa.Text(), nullable=False),
        sa.Column('app_id', sa.Text(), nullable=True),
        sa.Column('use_kind', sa.Text(), nullable=False),
        sa.Column('use_name', sa.Text(), nullable=False),
        sa.Column('secret_name', sa.Text(), nullable=False),
        sa.Column('reported_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.CheckConstraint("use_kind IN ('scheduled_task', 'workflow')", name='ck_secret_uses_kind'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'producer_kind', 'producer_id', 'use_kind', 'use_name', 'secret_name', name='uq_secret_uses'
        ),
    )
    op.create_index('idx_secret_uses_secret', 'secret_uses', ['secret_name'])


def downgrade() -> None:
    op.drop_index('idx_secret_uses_secret', table_name='secret_uses')
    op.drop_table('secret_uses')
