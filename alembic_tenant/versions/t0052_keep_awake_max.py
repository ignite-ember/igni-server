"""A profile caps how long its workspaces may be held awake

`vm_profiles.keep_awake_max_s`: the longest keep-awake window a
workspace of this profile may be given, in seconds. Null: the platform's
cap. Never more than the platform's (`max_keep_awake_s`).

Revision ID: t0052_keep_awake_max
Revises: t0051_approvals
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0052_keep_awake_max'
down_revision: Union[str, Sequence[str], None] = 't0051_approvals'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('vm_profiles', sa.Column('keep_awake_max_s', sa.Integer(), nullable=True))
    op.create_check_constraint(
        'ck_vm_profiles_keep_awake_max',
        'vm_profiles',
        'keep_awake_max_s IS NULL OR keep_awake_max_s BETWEEN 1 AND 86400',
    )


def downgrade() -> None:
    op.drop_constraint('ck_vm_profiles_keep_awake_max', 'vm_profiles', type_='check')
    op.drop_column('vm_profiles', 'keep_awake_max_s')
