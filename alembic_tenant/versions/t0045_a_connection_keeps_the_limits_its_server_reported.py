"""A connection keeps the limits its server reported

`inference_nodes.detected_limits`: what an own server's model listing said of
each model's maximum output and context length when last asked,
`[{"model", "max_output_tokens", "context_length"}]`. Empty until the next
Refresh models; nothing is guessed in its place.

The revision id names the change rather than a number, so it can be renumbered
when it is merged beside a branch that also took t0045.

Revision ID: t0045_detected_limits
Revises: t0044
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = 't0045_detected_limits'
down_revision: Union[str, Sequence[str], None] = 't0044'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'inference_nodes',
        sa.Column('detected_limits', JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
    )


def downgrade() -> None:
    op.drop_column('inference_nodes', 'detected_limits')
