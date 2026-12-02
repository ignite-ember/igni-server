"""A model connection has a name, apart from its id

`inference_nodes.name` is what the admin typed when adding the connection; the
server now gives every new connection a generated id, so a name another
organisation already uses can never be observed. Existing rows keep their ids
and get no name: the portal shows the id where there is none.

Revision ID: 0040
Revises: 0039
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0040'
down_revision: Union[str, Sequence[str], None] = '0039'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('inference_nodes', sa.Column('name', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('inference_nodes', 'name')
