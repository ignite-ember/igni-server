"""A usage budget per organisation, per model, per calendar day or month

`org_model_budgets` holds what the super admin allows an organisation of one
model in one period: tokens (input plus output), requests, or both. Nothing
is budgeted on upgrade.

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0039'
down_revision: Union[str, Sequence[str], None] = '0038'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'org_model_budgets',
        sa.Column('org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column('model', sa.Text(), nullable=False),
        sa.Column('period', sa.Text(), nullable=False),
        sa.Column('max_tokens', sa.BigInteger(), nullable=True),
        sa.Column('max_requests', sa.Integer(), nullable=True),
        sa.Column('updated_by_user_id', sa.Text(), sa.ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('org_id', 'model', 'period'),
        sa.CheckConstraint("period IN ('day', 'month')", name='ck_org_model_budgets_period'),
        sa.CheckConstraint(
            'max_tokens IS NOT NULL OR max_requests IS NOT NULL', name='ck_org_model_budgets_has_a_limit'
        ),
        sa.CheckConstraint(
            '(max_tokens IS NULL OR max_tokens >= 0) AND (max_requests IS NULL OR max_requests >= 0)',
            name='ck_org_model_budgets_not_negative',
        ),
    )


def downgrade() -> None:
    op.drop_table('org_model_budgets')
