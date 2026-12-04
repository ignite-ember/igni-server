"""Every organisation is offered every extension, and keeps its approvals in its own database

An extension approved for the server is offered to every organisation, and
acts in one only once that organisation's admins approve it. The super admin
no longer chooses organisations: `registered_clients.available_to` and
`extension_availability` go, so an extension narrowed to chosen ones is
offered to every organisation again — still enabled only where it was approved.

Each organisation's approvals move to its own database (tenant revision
t0043_ext_approvals): the rows of every active organisation are copied there,
creating the table first if that revision has not run yet, and the shared
`organisation_extension_approvals` is dropped. An organisation whose database
was never provisioned has used nothing, and a deleted one is detached; neither
has approvals to carry. A downgrade copies them back.

The revision id names the change rather than a number, so it can be renumbered
when it is merged beside a branch that also took 0046.

Revision ID: 0046_extensions_offered
Revises: 0045
Create Date: 2026-12-04

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.pool import NullPool

from alembic import op

revision: str = '0046_extensions_offered'
down_revision: Union[str, Sequence[str], None] = '0045'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TENANT_TABLE = (
    'CREATE TABLE IF NOT EXISTS organisation_extension_approvals ('
    'client_id TEXT NOT NULL PRIMARY KEY, '
    'state TEXT NOT NULL, '
    'decided_at TIMESTAMP WITH TIME ZONE NOT NULL, '
    'decided_by_user_id TEXT, '
    "CONSTRAINT ck_organisation_extension_approvals_state CHECK (state IN ('approved', 'revoked')))"
)


def _tenants() -> list[tuple[str, str]]:
    """Every active organisation and its database."""
    rows = op.get_bind().execute(sa.text("SELECT org_id, database FROM tenants WHERE state = 'active'"))
    return [(str(org_id), str(database)) for org_id, database in rows]


def _tenant_engine(database: str) -> sa.Engine:
    return sa.create_engine(op.get_bind().engine.url.set(database=database), poolclass=NullPool)


def upgrade() -> None:
    bind = op.get_bind()
    for org_id, database in _tenants():
        rows = bind.execute(
            sa.text(
                'SELECT client_id, state, decided_at, decided_by_user_id FROM organisation_extension_approvals '
                'WHERE org_id = :org_id'
            ),
            {'org_id': org_id},
        ).all()
        engine = _tenant_engine(database)
        try:
            with engine.begin() as tenant:
                tenant.execute(sa.text(_TENANT_TABLE))
                for client_id, state, decided_at, decided_by in rows:
                    tenant.execute(
                        sa.text(
                            'INSERT INTO organisation_extension_approvals '
                            '(client_id, state, decided_at, decided_by_user_id) VALUES (:c, :s, :d, :u) '
                            'ON CONFLICT (client_id) DO NOTHING'
                        ),
                        {'c': client_id, 's': state, 'd': decided_at, 'u': decided_by},
                    )
        finally:
            engine.dispose()
    op.drop_index('idx_organisation_extension_approvals_client', table_name='organisation_extension_approvals')
    op.drop_table('organisation_extension_approvals')
    op.drop_index('idx_extension_availability_org', table_name='extension_availability')
    op.drop_table('extension_availability')
    op.drop_constraint('ck_registered_clients_available_to', 'registered_clients', type_='check')
    op.drop_column('registered_clients', 'available_to')


def downgrade() -> None:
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
    bind = op.get_bind()
    for org_id, database in _tenants():
        engine = _tenant_engine(database)
        try:
            with engine.connect() as tenant:
                if tenant.execute(sa.text("SELECT to_regclass('organisation_extension_approvals')")).scalar() is None:
                    continue
                rows = tenant.execute(
                    sa.text(
                        'SELECT client_id, state, decided_at, decided_by_user_id FROM organisation_extension_approvals'
                    )
                ).all()
        finally:
            engine.dispose()
        for client_id, state, decided_at, decided_by in rows:
            bind.execute(
                sa.text(
                    'INSERT INTO organisation_extension_approvals '
                    '(org_id, client_id, state, decided_at, decided_by_user_id) '
                    'SELECT :o, :c, :s, :d, (SELECT user_id FROM users WHERE user_id = :u) '
                    'WHERE EXISTS (SELECT 1 FROM registered_clients WHERE client_id = :c) '
                    'AND EXISTS (SELECT 1 FROM organizations WHERE id = :o)'
                ),
                {'o': org_id, 'c': client_id, 's': state, 'd': decided_at, 'u': decided_by},
            )
