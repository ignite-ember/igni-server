"""A model connection is shared or owned by one organisation; every existing one is shared

`inference_nodes.owner_org_id` names the organisation that owns a
connection. Null is shared, and every row there before is left null, so
nothing changes for anyone on upgrade.

The downgrade deletes the owned rows before dropping the column: without
it, an organisation's own connection, with its credentials, would become
shared and serve every other organisation.

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-01

"""

import logging
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0035'
down_revision: Union[str, Sequence[str], None] = '0034'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

logger = logging.getLogger('alembic.runtime.migration')


def upgrade() -> None:
    op.add_column(
        'inference_nodes',
        sa.Column(
            'owner_org_id',
            sa.Text(),
            sa.ForeignKey('organizations.id', ondelete='CASCADE'),
            nullable=True,
        ),
    )
    op.create_index('idx_inference_nodes_owner_org', 'inference_nodes', ['owner_org_id'])


def downgrade() -> None:
    deleted = op.get_bind().execute(sa.text('DELETE FROM inference_nodes WHERE owner_org_id IS NOT NULL'))
    if deleted.rowcount:
        logger.warning('Deleted %d organisation-owned model connection(s): a shared plane has none', deleted.rowcount)
    op.drop_index('idx_inference_nodes_owner_org', table_name='inference_nodes')
    op.drop_column('inference_nodes', 'owner_org_id')
