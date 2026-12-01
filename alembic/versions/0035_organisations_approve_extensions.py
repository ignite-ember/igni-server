"""Each organisation approves an extension for itself; existing organisations keep the approved ones

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-01

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0035'
down_revision: Union[str, Sequence[str], None] = '0034'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'organisation_extension_approvals',
        sa.Column('org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.Column(
            'client_id', sa.Text(), sa.ForeignKey('registered_clients.client_id', ondelete='CASCADE'), nullable=False
        ),
        sa.Column('state', sa.Text(), nullable=False),
        sa.Column('decided_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('decided_by_user_id', sa.Text(), sa.ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True),
        sa.PrimaryKeyConstraint('org_id', 'client_id'),
        sa.CheckConstraint("state IN ('approved', 'revoked')", name='ck_organisation_extension_approvals_state'),
    )
    op.create_index('idx_organisation_extension_approvals_client', 'organisation_extension_approvals', ['client_id'])
    # Nothing breaks: every service approved today stays approved in every organisation that exists today.
    op.execute(
        "INSERT INTO organisation_extension_approvals (org_id, client_id, state, decided_at, decided_by_user_id) "
        "SELECT o.id, c.client_id, 'approved', now(), NULL FROM organizations o "
        "CROSS JOIN registered_clients c WHERE c.kind = 'service' AND c.state = 'approved'"
    )


def downgrade() -> None:
    op.drop_index('idx_organisation_extension_approvals_client', table_name='organisation_extension_approvals')
    op.drop_table('organisation_extension_approvals')
