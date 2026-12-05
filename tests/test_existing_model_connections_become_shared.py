"""Migration 0035: every connection there before is shared, an owned one goes with its organisation.

Runs against a throwaway database of its own, like `test_migration_round_trip.py`,
and is skipped where a database cannot be created.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, text

from alembic import command

from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_owners_{uuid.uuid4().hex[:8]}'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def config():
    admin = create_engine(_url('postgres'), isolation_level='AUTOCOMMIT')
    try:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH}'))
            conn.execute(text(f'CREATE DATABASE {_SCRATCH}'))
    except Exception as exc:  # pragma: no cover - environment dependent
        admin.dispose()
        pytest.skip(f'cannot create a scratch database here: {type(exc).__name__}: {exc}')
    cfg = Config('alembic.ini')
    cfg.set_main_option('sqlalchemy.url', _url(_SCRATCH))
    try:
        yield cfg
    finally:
        with admin.connect() as conn:
            conn.execute(
                text(
                    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
                    f"WHERE datname = '{_SCRATCH}' AND pid <> pg_backend_pid()"
                )
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH}'))
        admin.dispose()


def _run(sql: str, **params) -> list[tuple]:
    engine = create_engine(_url(_SCRATCH))
    try:
        with engine.begin() as conn:
            result = conn.execute(text(sql), params)
            return [tuple(row) for row in result] if result.returns_rows else []
    finally:
        engine.dispose()


def _seed_org(org_id: str) -> None:
    now = datetime.now(timezone.utc)
    user = f'owner-{org_id}'
    _run(
        'INSERT INTO users (id, user_id, email, hashed_password, auth_provider, created_at, updated_at) '
        "VALUES (:i, :u, :e, '', 'email', :n, :n)",
        i=str(uuid.uuid4()),
        u=user,
        e=f'{user}@example.com',
        n=now,
    )
    _run(
        'INSERT INTO organizations (id, slug, display_name, owner_user_id, created_at, updated_at) '
        'VALUES (:i, :s, :d, :o, :n, :n)',
        i=org_id,
        s=org_id,
        d=org_id,
        o=user,
        n=now,
    )


def _seed_node(node_id: str, *, org_id: str, owner: str | None = None) -> None:
    now = datetime.now(timezone.utc)
    columns, values = (
        'id, node_id, org_id, base_url, models, auth, created_at, updated_at',
        ":i, :nid, :o, :u, :m, 'none', :n, :n",
    )
    params = {'i': str(uuid.uuid4()), 'nid': node_id, 'o': org_id, 'u': 'http://gpu:8000', 'm': '["m"]', 'n': now}
    if owner is not None:
        columns, values = f'{columns}, owner_org_id', f'{values}, :w'
        params['w'] = owner
    _run(f'INSERT INTO inference_nodes ({columns}) VALUES ({values})', **params)


class TestTheUpgrade:
    """Ordered: each step leaves the database where the next needs it."""

    def test_1_a_connection_added_before_is_shared_after(self, config):
        command.upgrade(config, '0034')
        _seed_org('org-before')
        _seed_node('before-1', org_id='org-before')

        command.upgrade(config, '0035')

        assert _run("SELECT owner_org_id FROM inference_nodes WHERE node_id = 'before-1'") == [(None,)]

    def test_2_an_owned_connection_goes_with_its_organisation_and_a_shared_one_stays(self, config):
        _seed_org('org-owner')
        _seed_node('owned-1', org_id='org-owner', owner='org-owner')
        _seed_node('added-by-owner', org_id='org-owner')

        _run("DELETE FROM organizations WHERE id = 'org-owner'")

        remaining = {row[0] for row in _run('SELECT node_id FROM inference_nodes')}
        assert 'owned-1' not in remaining, 'an owned connection, with its credentials, outlived its organisation'
        assert {'before-1', 'added-by-owner'} <= remaining

    def test_3_the_downgrade_drops_owned_connections_rather_than_sharing_them(self, config):
        _seed_org('org-keep')
        _seed_node('owned-2', org_id='org-keep', owner='org-keep')

        command.downgrade(config, '0034')

        remaining = {row[0] for row in _run('SELECT node_id FROM inference_nodes')}
        assert 'owned-2' not in remaining, 'an owned connection would have become every organisation’s'
        assert 'before-1' in remaining

    def test_4_and_up_again(self, config):
        # As far as the shared plane still holds connections: 0048 moves them into each organisation's database.
        command.upgrade(config, '0047')

        assert _run("SELECT owner_org_id FROM inference_nodes WHERE node_id = 'before-1'") == [(None,)]
