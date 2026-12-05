"""Named secrets

`named_secrets` holds name → value pairs attached to one scope — a group,
an app, a VM profile or an app's space. Values are encrypted under
`SECRET_ENCRYPTION_KEY`; igni in a cloud VM reads the merged set at
session start and puts it in its agents' shell environment.

Revision ID: t0041
Revises: t0040
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0041'
down_revision: Union[str, Sequence[str], None] = 't0040'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'named_secrets',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('scope', sa.Text(), nullable=False),
        sa.Column('scope_id', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('value', sa.Text(), nullable=False),
        sa.Column('updated_by', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("scope IN ('group', 'app', 'profile', 'space')", name='ck_named_secrets_scope'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('scope', 'scope_id', 'name', name='uq_named_secrets_scope_name'),
    )


def downgrade() -> None:
    op.drop_table('named_secrets')
