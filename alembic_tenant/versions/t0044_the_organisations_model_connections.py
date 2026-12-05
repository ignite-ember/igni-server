"""The organisation's model connections, in its own database

`inference_nodes`: each connection with its encrypted credentials, its
models and their settings, its defaults and the models its server listed.
Shared migration 0048 creates this same table in every organisation's
database before copying the shared plane's rows in, so it is created here
only where it is missing.

Revision ID: t0044
Revises: t0043_ext_approvals
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = 't0044'
down_revision: Union[str, Sequence[str], None] = 't0043_ext_approvals'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table('inference_nodes'):
        return
    op.create_table(
        'inference_nodes',
        sa.Column('id', sa.Text(), primary_key=True),
        sa.Column('node_id', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=True),
        sa.Column('base_url', sa.Text(), nullable=False),
        sa.Column('models', JSONB(), nullable=False),
        sa.Column('api_key', sa.Text(), nullable=True),
        sa.Column('kind', sa.Text(), nullable=False, server_default=sa.text("'openai'")),
        sa.Column('region', sa.Text(), nullable=True),
        sa.Column('project', sa.Text(), nullable=True),
        sa.Column('auth', sa.Text(), nullable=False),
        sa.Column('auth_settings', JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column('credential', sa.Text(), nullable=True),
        sa.Column('model_ids', JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column('max_concurrent', sa.Integer(), nullable=False, server_default=sa.text('64')),
        sa.Column('multimodal', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('max_output_tokens', sa.Integer(), nullable=True),
        sa.Column('model_settings', JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column('discovered_models', JSONB(), nullable=True),
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('created_by_user_id', sa.Text(), nullable=True),
        sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint('node_id', name='uq_inference_nodes_node_id'),
    )


def downgrade() -> None:
    op.drop_table('inference_nodes')
