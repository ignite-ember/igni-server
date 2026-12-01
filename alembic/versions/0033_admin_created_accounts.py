"""An account an admin created, or whose password an admin reset, must choose its own password

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-01

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0033'
down_revision: Union[str, Sequence[str], None] = '0032'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'users',
        sa.Column('must_change_password', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    )


def downgrade() -> None:
    op.drop_column('users', 'must_change_password')
