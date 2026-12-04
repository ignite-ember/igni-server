"""Each model's own settings on a connection

`inference_nodes.model_max_output_tokens` becomes `model_settings`:
`[{"model", "enabled", "multimodal", "max_output_tokens", "max_concurrent"}]`,
each null taking the connection's own value. A model's maximum output set
before is kept; downgrading keeps only those.

Revision ID: 0045
Revises: 0044
Create Date: 2026-12-04

"""

from typing import Sequence, Union

from alembic import op

revision: str = '0045'
down_revision: Union[str, Sequence[str], None] = '0044'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column('inference_nodes', 'model_max_output_tokens', new_column_name='model_settings')
    op.execute(
        """
        UPDATE inference_nodes SET model_settings = COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'model', entry->'model',
                        'enabled', NULL,
                        'multimodal', NULL,
                        'max_output_tokens', entry->'max_output_tokens',
                        'max_concurrent', NULL
                    )
                    ORDER BY position
                )
                FROM jsonb_array_elements(model_settings) WITH ORDINALITY AS listed(entry, position)
            ),
            '[]'::jsonb
        )
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE inference_nodes SET model_settings = COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object('model', entry->'model', 'max_output_tokens', entry->'max_output_tokens')
                    ORDER BY position
                )
                FROM jsonb_array_elements(model_settings) WITH ORDINALITY AS listed(entry, position)
                WHERE jsonb_typeof(entry->'max_output_tokens') = 'number'
            ),
            '[]'::jsonb
        )
        """
    )
    op.alter_column('inference_nodes', 'model_settings', new_column_name='model_max_output_tokens')
