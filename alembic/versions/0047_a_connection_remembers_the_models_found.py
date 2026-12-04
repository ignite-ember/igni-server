"""The models an own server listed when last asked

`inference_nodes.discovered_models`: the ids the server's `/models` listed
when it was added or its models were last refreshed, served or not. Null
when it was never asked: a cloud's models are typed, never listed.

Revision ID: 0047
Revises: 0046_extensions_offered
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = '0047'
down_revision: Union[str, Sequence[str], None] = '0046_extensions_offered'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('inference_nodes', sa.Column('discovered_models', JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column('inference_nodes', 'discovered_models')
