"""Organisations have running limits and priority

`platform_capacity_caps` (one row, inserted here with the defaults) and
`org_capacity_quotas` (per organisation, null inherits): how many apps and
spaces may run at once, whether people count, the priority and the longest
wait for room. The gateway reads them resolved from `GET /v1/platform/capacity`
and polls by `revision` (`docs/service-identity.md` §11.5).

Revision ID: 0050
Revises: 0049
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0050'
down_revision: Union[str, Sequence[str], None] = '0049'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'platform_capacity_caps',
        sa.Column('id', sa.Integer(), server_default=sa.text('1'), nullable=False),
        sa.Column('max_running', sa.Integer(), nullable=True),
        sa.Column('count_people', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.Column('default_priority', sa.SmallInteger(), server_default=sa.text('5'), nullable=False),
        sa.Column('max_wait_s', sa.Integer(), server_default=sa.text('900'), nullable=False),
        sa.Column('aging_step_s', sa.Integer(), server_default=sa.text('60'), nullable=False),
        sa.Column('revision', sa.BigInteger(), server_default=sa.text('1'), nullable=False),
        sa.Column('updated_by_user_id', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint('id = 1', name='ck_platform_capacity_caps_one_row'),
        sa.CheckConstraint('max_running BETWEEN 1 AND 100000', name='ck_platform_capacity_caps_max_running'),
        sa.CheckConstraint('default_priority BETWEEN 1 AND 9', name='ck_platform_capacity_caps_priority'),
        sa.CheckConstraint('max_wait_s BETWEEN 60 AND 3600', name='ck_platform_capacity_caps_max_wait_s'),
        sa.CheckConstraint('aging_step_s BETWEEN 10 AND 600', name='ck_platform_capacity_caps_aging_step_s'),
        sa.CheckConstraint('revision >= 1', name='ck_platform_capacity_caps_revision'),
        sa.ForeignKeyConstraint(['updated_by_user_id'], ['users.user_id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.execute('INSERT INTO platform_capacity_caps (id) VALUES (1)')
    op.create_table(
        'org_capacity_quotas',
        sa.Column('org_id', sa.Text(), nullable=False),
        sa.Column('max_running', sa.Integer(), nullable=True),
        sa.Column('own_max_running', sa.Integer(), nullable=True),
        sa.Column('count_people', sa.Boolean(), nullable=True),
        sa.Column('priority', sa.SmallInteger(), nullable=True),
        sa.Column('app_priority_min', sa.SmallInteger(), nullable=True),
        sa.Column('app_priority_max', sa.SmallInteger(), nullable=True),
        sa.Column('max_wait_s', sa.Integer(), nullable=True),
        sa.Column('updated_by_user_id', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint('max_running BETWEEN 1 AND 100000', name='ck_org_capacity_quotas_max_running'),
        sa.CheckConstraint('own_max_running BETWEEN 1 AND 100000', name='ck_org_capacity_quotas_own_max_running'),
        sa.CheckConstraint('priority BETWEEN 1 AND 9', name='ck_org_capacity_quotas_priority'),
        sa.CheckConstraint('app_priority_min BETWEEN 1 AND 9', name='ck_org_capacity_quotas_app_priority_min'),
        sa.CheckConstraint('app_priority_max BETWEEN 1 AND 9', name='ck_org_capacity_quotas_app_priority_max'),
        sa.CheckConstraint(
            '(app_priority_min IS NULL) = (app_priority_max IS NULL)', name='ck_org_capacity_quotas_app_range_whole'
        ),
        sa.CheckConstraint('app_priority_min <= app_priority_max', name='ck_org_capacity_quotas_app_range_order'),
        sa.CheckConstraint('max_wait_s BETWEEN 60 AND 3600', name='ck_org_capacity_quotas_max_wait_s'),
        sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['updated_by_user_id'], ['users.user_id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('org_id'),
    )


def downgrade() -> None:
    op.drop_table('org_capacity_quotas')
    op.drop_table('platform_capacity_caps')
