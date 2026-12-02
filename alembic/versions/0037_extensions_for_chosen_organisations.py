"""An extension is available to every organisation or to chosen ones; every existing one to every organisation

`registered_clients.available_to` is `all` or `chosen`; with `chosen`, the
organisations it is available to are the rows of `extension_availability`.
Every client there before is left `all`, so nothing changes on upgrade.

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0037'
down_revision: Union[str, Sequence[str], None] = '0036'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'registered_clients', sa.Column('available_to', sa.Text(), nullable=False, server_default=sa.text("'all'"))
    )
    op.create_check_constraint(
        'ck_registered_clients_available_to', 'registered_clients', "available_to IN ('all', 'chosen')"
    )
    op.create_table(
        'extension_availability',
        sa.Column(
            'client_id', sa.Text(), sa.ForeignKey('registered_clients.client_id', ondelete='CASCADE'), nullable=False
        ),
        sa.Column('org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.PrimaryKeyConstraint('client_id', 'org_id'),
    )
    op.create_index('idx_extension_availability_org', 'extension_availability', ['org_id'])


def downgrade() -> None:
    op.drop_index('idx_extension_availability_org', table_name='extension_availability')
    op.drop_table('extension_availability')
    op.drop_constraint('ck_registered_clients_available_to', 'registered_clients', type_='check')
    op.drop_column('registered_clients', 'available_to')
