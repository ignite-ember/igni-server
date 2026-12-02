"""The platform's longest pause in memory

`platform_vm_caps.max_pause_s` (default 3600): no profile keeps a paused VM
in memory longer; a profile is served clamped to it.
`docs/service-identity.md` §12.5.

Revision ID: 0041
Revises: 0040
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0041'
down_revision: Union[str, Sequence[str], None] = '0040'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'platform_vm_caps', sa.Column('max_pause_s', sa.Integer(), nullable=False, server_default=sa.text('3600'))
    )


def downgrade() -> None:
    op.drop_column('platform_vm_caps', 'max_pause_s')
