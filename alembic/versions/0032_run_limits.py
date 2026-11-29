"""The platform's caps on an agent's turn, and each organisation's own limits

`null` leaves the value to the level above: an organisation's to the
platform's, the platform's to igni's defaults.

Revision ID: 0032
Revises: 0031
Create Date: 2026-11-29

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0032'
down_revision: Union[str, Sequence[str], None] = '0031'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'platform_run_caps',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('max_tool_calls', sa.Integer(), nullable=True),
        sa.Column('max_turn_seconds', sa.Integer(), nullable=True),
        sa.Column('max_turn_tokens', sa.Integer(), nullable=True),
        sa.Column('detect_loops', sa.Boolean(), nullable=True),
        sa.Column('updated_by_user_id', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.CheckConstraint('id = 1', name='ck_platform_run_caps_one_row'),
        sa.ForeignKeyConstraint(['updated_by_user_id'], ['users.user_id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_table(
        'org_run_quotas',
        sa.Column('org_id', sa.Text(), nullable=False),
        sa.Column('max_tool_calls', sa.Integer(), nullable=True),
        sa.Column('max_turn_seconds', sa.Integer(), nullable=True),
        sa.Column('max_turn_tokens', sa.Integer(), nullable=True),
        sa.Column('detect_loops', sa.Boolean(), nullable=True),
        sa.Column('updated_by_user_id', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['updated_by_user_id'], ['users.user_id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('org_id'),
    )


def downgrade() -> None:
    op.drop_table('org_run_quotas')
    op.drop_table('platform_run_caps')
