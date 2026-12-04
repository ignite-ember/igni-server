"""Each model's longest reply on a connection

`inference_nodes.model_max_output_tokens`: `[{"model", "max_output_tokens"}]`,
an admin's maximum output for a model the connection serves. It wins over
the connection's `max_output_tokens`, which wins over the model family's
default.

Revision ID: 0044
Revises: 0043
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = '0044'
down_revision: Union[str, Sequence[str], None] = '0043'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'inference_nodes',
        sa.Column(
            'model_max_output_tokens',
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column('inference_nodes', 'model_max_output_tokens')
