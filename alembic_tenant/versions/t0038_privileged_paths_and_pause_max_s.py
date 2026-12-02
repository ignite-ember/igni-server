"""A profile's privileged paths and how long a paused VM stays in memory

`privileged_paths`: the dangerous guest paths the profile's layer may
change; only a super admin adds one. `pause_max_s` (null: 300): seconds a
paused VM stays in memory before it goes to disk.
`docs/service-identity.md` §12.5.

Revision ID: t0038
Revises: t0037
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = 't0038'
down_revision: Union[str, Sequence[str], None] = 't0037'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'vm_profiles',
        sa.Column('privileged_paths', postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
    )
    op.add_column('vm_profiles', sa.Column('pause_max_s', sa.Integer(), nullable=True))
    op.create_check_constraint(
        'ck_vm_profiles_pause_max_s', 'vm_profiles', 'pause_max_s IS NULL OR pause_max_s BETWEEN 0 AND 86400'
    )


def downgrade() -> None:
    op.drop_constraint('ck_vm_profiles_pause_max_s', 'vm_profiles', type_='check')
    op.drop_column('vm_profiles', 'pause_max_s')
    op.drop_column('vm_profiles', 'privileged_paths')
