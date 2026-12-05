"""The usage history keeps each VM's network and disk traffic and each node's CPU

Fleet's live snapshot now carries each VM's network in and out and disk
read and write, in bytes a second, and each node's CPU in use and its
CPUs. `cloud_vm_usage` gains a sum and a peak of each rate,
`cloud_node_usage` a sum and a peak of the CPU in use and the CPUs. All
are nullable: periods recorded before, or from an older Fleet, have none,
and the portal shows them as not reported.

Revision ID: 0049
Revises: 0048
Create Date: 2026-12-05

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0049'
down_revision: Union[str, Sequence[str], None] = '0048'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_VM_RATES = (
    'network_in_bytes_per_s',
    'network_out_bytes_per_s',
    'disk_read_bytes_per_s',
    'disk_write_bytes_per_s',
)


def upgrade() -> None:
    for rate in _VM_RATES:
        op.add_column('cloud_vm_usage', sa.Column(f'{rate}_sum', sa.Float(), nullable=True))
        op.add_column('cloud_vm_usage', sa.Column(f'{rate}_max', sa.Float(), nullable=True))
    op.add_column('cloud_node_usage', sa.Column('cpu_pct_sum', sa.Float(), nullable=True))
    op.add_column('cloud_node_usage', sa.Column('cpu_pct_max', sa.Float(), nullable=True))
    op.add_column('cloud_node_usage', sa.Column('cpus', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('cloud_node_usage', 'cpus')
    op.drop_column('cloud_node_usage', 'cpu_pct_max')
    op.drop_column('cloud_node_usage', 'cpu_pct_sum')
    for rate in reversed(_VM_RATES):
        op.drop_column('cloud_vm_usage', f'{rate}_max')
        op.drop_column('cloud_vm_usage', f'{rate}_sum')
