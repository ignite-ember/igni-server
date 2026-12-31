"""Sealed secrets, the organisation's own level, locks, and levels that take sealed secrets only

`sealed_secrets` is beside `named_secrets`, so a server from before it hands none to a VM. Both take the scope
`organisation`. `secret_locks` names the secrets no lower level may replace; `sealed_only_levels` the groups and VM
profiles whose new secrets must be sealed (`docs/service-identity.md` §17.5).

Revision ID: t0069_sealed_secrets
Revises: t0068_docchain_ask_spaces
Create Date: 2026-12-31

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = 't0069_sealed_secrets'
down_revision: Union[str, Sequence[str], None] = 't0068_docchain_ask_spaces'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_BEFORE = "scope IN ('group', 'app', 'profile', 'space', 'person')"
_NOW = "scope IN ('organisation', 'group', 'app', 'profile', 'space', 'person')"


def upgrade() -> None:
    op.create_table(
        'sealed_secrets',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('scope', sa.Text(), nullable=False),
        sa.Column('scope_id', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('value', sa.Text(), nullable=False),
        sa.Column('services', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('addresses', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('kind', sa.Text(), server_default='value', nullable=False),
        sa.Column('updated_by', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint(_NOW, name='ck_sealed_secrets_scope'),
        sa.CheckConstraint("kind IN ('value')", name='ck_sealed_secrets_kind'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('scope', 'scope_id', 'name', name='uq_sealed_secrets_scope_name'),
    )
    op.create_table(
        'secret_locks',
        sa.Column('scope', sa.Text(), nullable=False),
        sa.Column('scope_id', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.CheckConstraint("scope IN ('organisation', 'profile', 'group')", name='ck_secret_locks_scope'),
        sa.PrimaryKeyConstraint('scope', 'scope_id', 'name'),
    )
    op.create_table(
        'sealed_only_levels',
        sa.Column('scope', sa.Text(), nullable=False),
        sa.Column('scope_id', sa.Text(), nullable=False),
        sa.CheckConstraint("scope IN ('profile', 'group')", name='ck_sealed_only_levels_scope'),
        sa.PrimaryKeyConstraint('scope', 'scope_id'),
    )
    op.drop_constraint('ck_named_secrets_scope', 'named_secrets', type_='check')
    op.create_check_constraint('ck_named_secrets_scope', 'named_secrets', _NOW)


def downgrade() -> None:
    op.execute("DELETE FROM named_secrets WHERE scope = 'organisation'")
    op.drop_constraint('ck_named_secrets_scope', 'named_secrets', type_='check')
    op.create_check_constraint('ck_named_secrets_scope', 'named_secrets', _BEFORE)
    op.drop_table('sealed_only_levels')
    op.drop_table('secret_locks')
    op.drop_table('sealed_secrets')
