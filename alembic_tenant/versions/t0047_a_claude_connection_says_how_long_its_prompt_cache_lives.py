"""A Claude connection says how long its prompt cache lives

`inference_nodes.prompt_cache_ttl`: `5m` or `1h`, the connection-wide default
a model's own `model_settings[].prompt_cache_ttl` overrides. Null, as every
existing row is, is five minutes: what Claude does when not asked.

Revision ID: t0047_prompt_cache_ttl
Revises: t0046
Create Date: 2026-12-05

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0047_prompt_cache_ttl'
down_revision: Union[str, Sequence[str], None] = 't0046'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('inference_nodes', sa.Column('prompt_cache_ttl', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('inference_nodes', 'prompt_cache_ttl')
