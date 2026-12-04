"""The cloud's usage history: each VM's and each node's CPU and memory over time

The live snapshot is sampled once a minute into minute periods and, summed,
into fifteen-minute ones. `cloud_usage_buckets` counts the snapshots in each
period; `cloud_vm_usage` keeps each producer's VM's sums and peaks, under its
organisation; `cloud_node_usage` each node's. The retention round deletes
minute periods after `CLOUD_USAGE_FINE_HOURS` and the rest after
`CLOUD_USAGE_RETENTION_DAYS`.

Revision ID: 0043
Revises: 0042
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0043'
down_revision: Union[str, Sequence[str], None] = '0042'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'cloud_usage_buckets',
        sa.Column('resolution_s', sa.SmallInteger(), nullable=False),
        sa.Column('bucket_start', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('samples', sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint('resolution_s', 'bucket_start', name='pk_cloud_usage_buckets'),
    )
    op.create_table(
        'cloud_vm_usage',
        sa.Column('resolution_s', sa.SmallInteger(), nullable=False),
        sa.Column('bucket_start', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('org_id', sa.Text(), nullable=False),
        sa.Column('producer_kind', sa.Text(), nullable=False),
        sa.Column('producer_id', sa.Text(), nullable=False),
        sa.Column('node_id', sa.Text(), nullable=True),
        sa.Column('samples', sa.Integer(), nullable=False),
        sa.Column('cpu_pct_sum', sa.Float(), nullable=False),
        sa.Column('cpu_pct_max', sa.Float(), nullable=False),
        sa.Column('memory_used_mib_sum', sa.BigInteger(), nullable=False),
        sa.Column('memory_used_mib_max', sa.Integer(), nullable=False),
        sa.Column('memory_limit_mib', sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(['org_id'], ['organizations.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint(
            'resolution_s', 'bucket_start', 'org_id', 'producer_kind', 'producer_id', name='pk_cloud_vm_usage'
        ),
    )
    op.create_index('ix_cloud_vm_usage_org_period', 'cloud_vm_usage', ['org_id', 'resolution_s', 'bucket_start'])
    op.create_table(
        'cloud_node_usage',
        sa.Column('resolution_s', sa.SmallInteger(), nullable=False),
        sa.Column('bucket_start', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('node_id', sa.Text(), nullable=False),
        sa.Column('samples', sa.Integer(), nullable=False),
        sa.Column('vms_sum', sa.BigInteger(), nullable=False),
        sa.Column('vms_max', sa.Integer(), nullable=False),
        sa.Column('memory_used_mib_sum', sa.BigInteger(), nullable=False),
        sa.Column('memory_used_mib_max', sa.Integer(), nullable=False),
        sa.Column('memory_capacity_mib', sa.Integer(), nullable=True),
        sa.PrimaryKeyConstraint('resolution_s', 'bucket_start', 'node_id', name='pk_cloud_node_usage'),
    )


def downgrade() -> None:
    op.drop_table('cloud_node_usage')
    op.drop_index('ix_cloud_vm_usage_org_period', table_name='cloud_vm_usage')
    op.drop_table('cloud_vm_usage')
    op.drop_table('cloud_usage_buckets')
