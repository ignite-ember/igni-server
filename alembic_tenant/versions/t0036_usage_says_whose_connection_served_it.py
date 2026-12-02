"""Chat usage says whether the connection that served a turn was shared or the organisation's own

`backend_scope` is `shared` or `organization` (`ConnectionScope`), beside
`backend_id`. Null before t0036.

Revision ID: t0036
Revises: t0035
Create Date: 2026-12-01

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0036'
down_revision: Union[str, Sequence[str], None] = 't0035'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('chat_usage', sa.Column('backend_scope', sa.String(32), nullable=True))


def downgrade() -> None:
    op.drop_column('chat_usage', 'backend_scope')
