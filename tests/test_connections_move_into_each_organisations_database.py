"""Migration 0048: the shared plane's connections move into each organisation's own database.

An organisation's own connection goes to its database under its id; a
shared one available to all goes to every active organisation's, and one
available to chosen organisations to each chosen one's, each under a new
id. A copy keeps the credentials (still the same ciphertext), the models,
each model's settings and the defaults. The shared tables then go. Runs on
throwaway databases of its own, and is skipped where they cannot be made.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, text

from alembic import command

from app.db.sql.tenant_migrator import TENANT_MIGRATIONS
from tests.conftest import TEST_DB_URL_SYNC

_SHARED = f'igni_move_{uuid.uuid4().hex[:8]}'
#: Each organisation's database, by org id; org-c's was never opened, so it has none.
_TENANTS = {'org-a': f'{_SHARED}_t1', 'org-b': f'{_SHARED}_t2'}
ORGS = ('org-a', 'org-b', 'org-c')
SETTINGS = [{'model': 'b', 'enabled': False, 'multimodal': True, 'max_output_tokens': 4096, 'max_concurrent': 2}]


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


def _admin(sql: str) -> None:
    engine = create_engine(_url('postgres'), isolation_level='AUTOCOMMIT')
    try:
        with engine.connect() as conn:
            if sql.startswith('DROP'):
                name = sql.rsplit(' ', 1)[1]
                conn.execute(
                    text(
                        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
                        f"WHERE datname = '{name}' AND pid <> pg_backend_pid()"
                    )
                )
            conn.execute(text(sql))
    finally:
        engine.dispose()


@pytest.fixture(scope='module')
def config():
    try:
        for database in (_SHARED, *_TENANTS.values()):
            _admin(f'DROP DATABASE IF EXISTS {database}')
            _admin(f'CREATE DATABASE {database}')
    except Exception as exc:  # pragma: no cover - environment dependent
        pytest.skip(f'cannot create scratch databases here: {type(exc).__name__}: {exc}')
    cfg = Config('alembic.ini')
    cfg.set_main_option('sqlalchemy.url', _url(_SHARED))
    try:
        yield cfg
    finally:
        for database in (_SHARED, *_TENANTS.values()):
            _admin(f'DROP DATABASE IF EXISTS {database}')


def _run(database: str, sql: str, **params) -> list[tuple]:
    engine = create_engine(_url(database))
    try:
        with engine.begin() as conn:
            result = conn.execute(text(sql), params)
            return [tuple(row) for row in result] if result.returns_rows else []
    finally:
        engine.dispose()


def _seed() -> None:
    now = datetime.now(timezone.utc)
    _run(
        _SHARED,
        'INSERT INTO users (id, user_id, email, hashed_password, auth_provider, created_at, updated_at) '
        "VALUES (:i, 'owner', 'owner@example.com', '', 'email', :n, :n)",
        i=str(uuid.uuid4()),
        n=now,
    )
    for number, org in enumerate(ORGS, start=1):
        _run(
            _SHARED,
            'INSERT INTO organizations (id, slug, display_name, owner_user_id, created_at, updated_at) '
            "VALUES (:i, :i, :i, 'owner', :n, :n)",
            i=org,
            n=now,
        )
        if org in _TENANTS:
            _run(
                _SHARED,
                "INSERT INTO tenants (org_id, number, database, state, created_at) VALUES (:o, :k, :d, 'active', :n)",
                o=org,
                k=number,
                d=_TENANTS[org],
                n=now,
            )


def _node(node_id: str, *, owner: str | None = None, available_to: str = 'all', chosen: tuple = ()) -> None:
    now = datetime.now(timezone.utc)
    _run(
        _SHARED,
        'INSERT INTO inference_nodes (id, node_id, name, owner_org_id, available_to, base_url, models, api_key, '
        'auth, max_concurrent, multimodal, max_output_tokens, model_settings, discovered_models, created_by_user_id, '
        'created_at, updated_at) VALUES (:i, :nid, :nid, :owner, :to, \'http://gpu:8000/v1\', \'["a", "b"]\', '
        "'gAAAA-cipher', 'api_key', 8, true, 64000, CAST(:s AS jsonb), '[\"a\", \"b\", \"c\"]', 'owner', :n, :n)",
        i=str(uuid.uuid4()),
        nid=node_id,
        owner=owner,
        to=available_to,
        s=json.dumps(SETTINGS),
        n=now,
    )
    for org in chosen:
        _run(_SHARED, 'INSERT INTO inference_node_orgs (node_id, org_id) VALUES (:nid, :o)', nid=node_id, o=org)


def _in(org: str) -> list[tuple]:
    return _run(
        _TENANTS[org],
        'SELECT name, node_id, base_url, models, api_key, max_concurrent, multimodal, max_output_tokens, '
        'model_settings, discovered_models, enabled, created_by_user_id FROM inference_nodes ORDER BY name',
    )


class TestTheMove:
    """Ordered: each step leaves the databases where the next needs it."""

    def test_1_each_connection_lands_in_every_organisation_it_belonged_to(self, config):
        command.upgrade(config, '0047')
        _seed()
        _node('everyone')
        _node('some', available_to='chosen', chosen=('org-b', 'org-c'))
        _node('mine', owner='org-a')
        _node('theirs', owner='org-c')

        command.upgrade(config, '0048')

        assert [row[0] for row in _in('org-a')] == ['everyone', 'mine']
        assert [row[0] for row in _in('org-b')] == ['everyone', 'some']

    def test_2_a_copy_keeps_everything_and_an_own_connection_keeps_its_id(self, config):
        rows = _in('org-a') + _in('org-b')
        kept = {row[0]: row for row in rows}

        assert kept['mine'][1] == 'mine'
        for name, node_id, base_url, models, api_key, slots, images, output, settings, found, on, by in rows:
            if name != 'mine':
                assert node_id.startswith(f'{name}-') and len(node_id.rsplit('-', 1)[1]) == 8
            assert (base_url, models, api_key) == ('http://gpu:8000/v1', ['a', 'b'], 'gAAAA-cipher')
            assert (slots, images, output, settings, found, on, by) == (
                8,
                True,
                64000,
                SETTINGS,
                ['a', 'b', 'c'],
                True,
                'owner',
            )

    def test_3_the_shared_plane_holds_none(self, config):
        tables = {row[0] for row in _run(_SHARED, "SELECT tablename FROM pg_tables WHERE schemaname = 'public'")}

        assert 'inference_nodes' not in tables and 'inference_node_orgs' not in tables

    def test_4_the_tenant_migration_finds_the_table_there_and_leaves_it(self, config):
        tenant = Config()
        tenant.set_main_option('script_location', str(TENANT_MIGRATIONS))
        tenant.set_main_option('sqlalchemy.url', _url(_TENANTS['org-a']))

        command.upgrade(tenant, 'head')

        assert [row[0] for row in _in('org-a')] == ['everyone', 'mine']

    def test_5_a_downgrade_brings_back_the_shared_tables_empty(self, config):
        command.downgrade(config, '0047')

        assert _run(_SHARED, 'SELECT count(*) FROM inference_nodes') == [(0,)]
        assert _run(_SHARED, 'SELECT count(*) FROM inference_node_orgs') == [(0,)]
        assert len(_in('org-a')) == 2, "the organisations' connections stay where they are"
