"""A shared model connection is available to every organisation or to chosen ones; every existing one to every one

`inference_nodes.available_to` is `all` or `chosen`; it means something only
while the connection is shared. With `chosen`, the organisations that may use
it are the rows of `inference_node_orgs`. Every connection there before is
left `all`, so nothing changes on upgrade.

Revision ID: 0038
Revises: 0037
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0038'
down_revision: Union[str, Sequence[str], None] = '0037'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'inference_nodes', sa.Column('available_to', sa.Text(), nullable=False, server_default=sa.text("'all'"))
    )
    op.create_check_constraint('ck_inference_nodes_available_to', 'inference_nodes', "available_to IN ('all', 'chosen')")
    op.create_table(
        'inference_node_orgs',
        sa.Column(
            'node_id', sa.Text(), sa.ForeignKey('inference_nodes.node_id', ondelete='CASCADE'), nullable=False
        ),
        sa.Column('org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.PrimaryKeyConstraint('node_id', 'org_id'),
    )
    op.create_index('idx_inference_node_orgs_org', 'inference_node_orgs', ['org_id'])


def downgrade() -> None:
    op.drop_index('idx_inference_node_orgs_org', table_name='inference_node_orgs')
    op.drop_table('inference_node_orgs')
    op.drop_constraint('ck_inference_nodes_available_to', 'inference_nodes', type_='check')
    op.drop_column('inference_nodes', 'available_to')
