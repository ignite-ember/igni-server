"""A model connection's longest reply

`inference_nodes.max_output_tokens`: the most output tokens a request may ask
of the connection; the proxy clamps a request asking for more, and the model
list reports it. Null is the model family's default.

Revision ID: 0042
Revises: 0041
Create Date: 2026-12-03

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0042'
down_revision: Union[str, Sequence[str], None] = '0041'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('inference_nodes', sa.Column('max_output_tokens', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('inference_nodes', 'max_output_tokens')
