"""Model connections move into each organisation's own database; nothing is shared

Every connection now belongs to one organisation and lives in that
organisation's database (tenant `inference_nodes`, created by t0044). This
copies the shared plane's rows there, then drops them:

- an organisation's own connection goes to its organisation, under its id;
- a shared one available to all goes to every active organisation, and one
  available to chosen organisations to each chosen one, each copy under a
  new id (its name plus a random suffix, as the portal makes them).

A copy keeps everything else as it is: the credentials still encrypted
under the same key, the models, each model's settings, the defaults, the
discovered list and whether it is enabled. The tenant table is created
here where it is missing, exactly as t0044 creates it, so the copy does not
depend on the tenant migrations having run first; a copy already there is
left (re-running is safe). `inference_nodes` and `inference_node_orgs` then
leave the shared plane.

Downgrade recreates the shared tables empty: the connections stay in the
organisations' databases.

Revision ID: 0048
Revises: 0047
Create Date: 2026-12-04

"""

import json
import secrets
from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import Connection
from sqlalchemy.pool import NullPool

from alembic import op

revision: str = '0048'
down_revision: Union[str, Sequence[str], None] = '0047'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

#: The tenant table, as t0044 creates it.
_TENANT_TABLE = """
CREATE TABLE IF NOT EXISTS inference_nodes (
    id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL,
    name TEXT,
    base_url TEXT NOT NULL,
    models JSONB NOT NULL,
    api_key TEXT,
    kind TEXT NOT NULL DEFAULT 'openai',
    region TEXT,
    project TEXT,
    auth TEXT NOT NULL,
    auth_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    credential TEXT,
    model_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
    max_concurrent INTEGER NOT NULL DEFAULT 64,
    multimodal BOOLEAN NOT NULL DEFAULT false,
    max_output_tokens INTEGER,
    model_settings JSONB NOT NULL DEFAULT '[]'::jsonb,
    discovered_models JSONB,
    enabled BOOLEAN NOT NULL DEFAULT true,
    created_by_user_id TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT uq_inference_nodes_node_id UNIQUE (node_id)
)
"""

#: Every column a copy takes as it is.
_KEPT = (
    'name',
    'base_url',
    'models',
    'api_key',
    'kind',
    'region',
    'project',
    'auth',
    'auth_settings',
    'credential',
    'model_ids',
    'max_concurrent',
    'multimodal',
    'max_output_tokens',
    'model_settings',
    'discovered_models',
    'enabled',
    'created_by_user_id',
)
_JSON = {'models', 'auth_settings', 'model_ids', 'model_settings', 'discovered_models'}


def upgrade() -> None:
    shared = op.get_bind()
    databases = dict(shared.execute(sa.text("SELECT org_id, database FROM tenants WHERE state = 'active'")).all())
    if databases:
        _copy(shared, databases)
    op.drop_index('idx_inference_node_orgs_org', table_name='inference_node_orgs')
    op.drop_table('inference_node_orgs')
    op.drop_table('inference_nodes')


def _copy(shared: Connection, databases: dict[str, str]) -> None:
    """Each shared-plane connection into the database of every organisation it belongs to."""
    chosen: dict[str, list[str]] = {}
    for node_id, org_id in shared.execute(sa.text('SELECT node_id, org_id FROM inference_node_orgs')).all():
        chosen.setdefault(node_id, []).append(org_id)
    columns = ', '.join(_KEPT)
    rows = shared.execute(
        sa.text(f'SELECT node_id, owner_org_id, available_to, {columns} FROM inference_nodes')
    ).mappings()
    copies: dict[str, list[dict]] = {}
    for row in rows:
        if row['owner_org_id'] is not None:
            targets = [(row['owner_org_id'], row['node_id'])]
        else:
            orgs = chosen.get(row['node_id'], []) if row['available_to'] == 'chosen' else list(databases)
            name = row['name'] or row['node_id']
            targets = [(org, f'{name[:119]}-{secrets.token_hex(4)}') for org in orgs]
        for org_id, node_id in targets:
            if org_id in databases:
                values = {column: row[column] for column in _KEPT}
                values['name'] = row['name'] or row['node_id']
                copies.setdefault(org_id, []).append({**values, 'node_id': node_id})
    url = shared.engine.url
    for org_id, database in databases.items():
        engine = sa.create_engine(url.set(database=database), poolclass=NullPool)
        try:
            with engine.begin() as tenant:
                tenant.execute(sa.text(_TENANT_TABLE))
                for values in copies.get(org_id, []):
                    _insert(tenant, values)
        finally:
            engine.dispose()


def _insert(tenant: Connection, values: dict) -> None:
    names = ['node_id', *_KEPT]
    placeholders = ', '.join(f'CAST(:{name} AS jsonb)' if name in _JSON else f':{name}' for name in names)
    params = {
        name: (None if values[name] is None else json.dumps(values[name])) if name in _JSON else values[name]
        for name in names
    }
    tenant.execute(
        sa.text(
            f'INSERT INTO inference_nodes (id, {", ".join(names)}) '
            f'VALUES (gen_random_uuid()::text, {placeholders}) ON CONFLICT (node_id) DO NOTHING'
        ),
        params,
    )


def downgrade() -> None:
    op.create_table(
        'inference_nodes',
        sa.Column('id', sa.Text(), primary_key=True),
        sa.Column('node_id', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=True),
        sa.Column('org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='SET NULL'), nullable=True),
        sa.Column('owner_org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=True),
        sa.Column('available_to', sa.Text(), nullable=False, server_default=sa.text("'all'")),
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
        sa.Column('created_by_user_id', sa.Text(), sa.ForeignKey('users.user_id', ondelete='SET NULL'), nullable=True),
        sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint('node_id', name='uq_inference_nodes_node_id'),
        sa.CheckConstraint("available_to IN ('all', 'chosen')", name='ck_inference_nodes_available_to'),
    )
    op.create_index('idx_inference_nodes_org', 'inference_nodes', ['org_id'])
    op.create_index('idx_inference_nodes_owner_org', 'inference_nodes', ['owner_org_id'])
    op.create_table(
        'inference_node_orgs',
        sa.Column('node_id', sa.Text(), sa.ForeignKey('inference_nodes.node_id', ondelete='CASCADE'), nullable=False),
        sa.Column('org_id', sa.Text(), sa.ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False),
        sa.PrimaryKeyConstraint('node_id', 'org_id'),
    )
    op.create_index('idx_inference_node_orgs_org', 'inference_node_orgs', ['org_id'])
