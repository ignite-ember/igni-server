"""What the paid modules report: each one's count against its band, and the time VMs spend awake

`licence_seat_reports` keeps the last count each module sent. Awake time is
kept per organisation per UTC day; `awake_report_intervals` remembers the
intervals each platform client has reported, so a report sent twice counts once.

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-01

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0034'
down_revision: Union[str, Sequence[str], None] = '0033'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'licence_seat_reports',
        sa.Column('module', sa.Text(), nullable=False),
        sa.Column('people', sa.Integer(), nullable=False),
        sa.Column('band', sa.Integer(), nullable=True),
        sa.Column('over_band', sa.Boolean(), nullable=False),
        sa.Column('grace_ends', sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column('term_start', sa.Date(), nullable=True),
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('reported_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('module'),
    )
    op.create_table(
        'org_awake_days',
        sa.Column('org_id', sa.Text(), nullable=False),
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('awake_vm_seconds', sa.BigInteger(), nullable=False),
        sa.Column('reported_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('org_id', 'day'),
    )
    op.create_table(
        'awake_report_intervals',
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('interval_start', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('interval_end', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('recorded_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('client_id', 'interval_start', name='pk_awake_report_intervals'),
    )


def downgrade() -> None:
    op.drop_table('awake_report_intervals')
    op.drop_table('org_awake_days')
    op.drop_table('licence_seat_reports')
