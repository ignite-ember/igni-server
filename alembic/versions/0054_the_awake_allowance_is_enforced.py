"""The awake allowance is enforced

`org_vm_quotas.own_awake_vm_seconds_per_month`: the organisation's own
allowance, at most the super admin's ceiling. `org_vm_quotas.exhausted_month`:
the month whose allowance was reached, which the capacity document lists
so the gateway refuses new wakes. `platform_awake_allowance`: the server's
default for an organisation with no ceiling of its own.

Revision ID: 0054_awake_enforced
Revises: 0053_audit_chain
Create Date: 2026-12-22

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0054_awake_enforced'
down_revision: Union[str, Sequence[str], None] = '0053_audit_chain'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('org_vm_quotas', sa.Column('own_awake_vm_seconds_per_month', sa.BigInteger(), nullable=True))
    op.add_column('org_vm_quotas', sa.Column('exhausted_month', sa.Text(), nullable=True))
    op.create_table(
        'platform_awake_allowance',
        sa.Column('id', sa.Integer(), server_default=sa.text('1'), nullable=False),
        sa.Column('awake_vm_seconds_per_month', sa.BigInteger(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.CheckConstraint('id = 1', name='ck_platform_awake_allowance_one_row'),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade() -> None:
    op.drop_table('platform_awake_allowance')
    op.drop_column('org_vm_quotas', 'exhausted_month')
    op.drop_column('org_vm_quotas', 'own_awake_vm_seconds_per_month')
