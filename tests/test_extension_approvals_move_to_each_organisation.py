"""Migration 0046 and tenant t0043: approvals move to each organisation's own database, and chosen ones are gone.

An extension narrowed to chosen organisations is offered to every one again,
still enabled only where it was approved; `available_to` and
`extension_availability` go. Each active organisation's approvals are copied
into its own database and the shared table is dropped; a downgrade copies them
back. Runs in scratch databases of its own: a shared plane and two tenants.
"""

from __future__ import annotations

import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, text

from alembic import command

from tests.conftest import TEST_DB_URL_SYNC

_PREFIX = f'igni_moved_{uuid.uuid4().hex[:8]}'
_SHARED = _PREFIX
_ACME = f'{_PREFIX}_t1'
_GLOBEX = f'{_PREFIX}_t2'
_GONE = f'{_PREFIX}_t3'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


def _tenant_cfg(database: str) -> Config:
    cfg = Config()
    cfg.set_main_option('script_location', 'alembic_tenant')
    cfg.set_main_option('sqlalchemy.url', _url(database))
    return cfg


@pytest.fixture(scope='module')
def shared():
    admin = create_engine(_url('postgres'), isolation_level='AUTOCOMMIT')
    databases = (_SHARED, _ACME, _GLOBEX, _GONE)
    try:
        with admin.connect() as conn:
            for database in databases:
                conn.execute(text(f'DROP DATABASE IF EXISTS {database}'))
                conn.execute(text(f'CREATE DATABASE {database}'))
    except Exception as exc:  # pragma: no cover - environment dependent
        admin.dispose()
        pytest.skip(f'cannot create a scratch database here: {type(exc).__name__}: {exc}')
    cfg = Config('alembic.ini')
    cfg.set_main_option('sqlalchemy.url', _url(_SHARED))
    try:
        yield cfg
    finally:
        with admin.connect() as conn:
            for database in databases:
                conn.execute(
                    text(
                        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
                        f"WHERE datname = '{database}' AND pid <> pg_backend_pid()"
                    )
                )
                conn.execute(text(f'DROP DATABASE IF EXISTS {database}'))
        admin.dispose()


def _run(database: str, sql: str, **binds: object) -> list[tuple[object, ...]]:
    engine = create_engine(_url(database))
    try:
        with engine.begin() as conn:
            result = conn.execute(text(sql), binds)
            return [tuple(row) for row in result.all()] if result.returns_rows else []
    finally:
        engine.dispose()


def _exists(database: str, table: str) -> bool:
    return _run(database, 'SELECT to_regclass(:t)', t=table) != [(None,)]


def _seed() -> None:
    for org_id in ('acme', 'globex', 'gone', 'unused'):
        _run(
            _SHARED,
            'INSERT INTO organizations (id, slug, display_name, owner_user_id, created_at, updated_at) '
            "VALUES (:id, :id, :id, 'owner', now(), now())",
            id=org_id,
        )
    for number, (org_id, database, state) in enumerate(
        (('acme', _ACME, 'active'), ('globex', _GLOBEX, 'active'), ('gone', _GONE, 'detached')), start=1
    ):
        _run(
            _SHARED,
            'INSERT INTO tenants (org_id, number, database, state, created_at) VALUES (:o, :n, :d, :s, now())',
            o=org_id,
            n=number,
            d=database,
            s=state,
        )
    for client_id, available_to in (('codeindex', 'all'), ('artifacts', 'chosen')):
        _run(
            _SHARED,
            'INSERT INTO registered_clients '
            '(client_id, kind, name, base_url, redirect_uris, jwks, thumbprint, state, created_at, available_to) '
            "VALUES (:id, 'service', :id, 'https://x', '[]'::jsonb, '{}'::jsonb, :id, 'approved', now(), :a)",
            id=client_id,
            a=available_to,
        )
    _run(_SHARED, "INSERT INTO extension_availability (client_id, org_id) VALUES ('artifacts', 'acme')")
    for org_id, client_id, state in (
        ('acme', 'codeindex', 'approved'),
        ('acme', 'artifacts', 'revoked'),
        ('globex', 'artifacts', 'approved'),
        ('gone', 'codeindex', 'approved'),
    ):
        _run(
            _SHARED,
            'INSERT INTO organisation_extension_approvals (org_id, client_id, state, decided_at, decided_by_user_id) '
            "VALUES (:o, :c, :s, '2026-12-01T10:00:00Z', NULL)",
            o=org_id,
            c=client_id,
            s=state,
        )


def _tenant_rows(database: str) -> set[tuple[object, ...]]:
    return set(_run(database, 'SELECT client_id, state FROM organisation_extension_approvals'))


class TestTheMove:
    """Ordered: each step leaves the databases where the next needs them."""

    def test_1_the_approvals_reach_each_active_organisations_database(self, shared):
        command.upgrade(shared, '0045')
        for database in (_ACME, _GLOBEX, _GONE):
            command.upgrade(_tenant_cfg(database), 't0042')
        _seed()

        command.upgrade(shared, '0046_extensions_offered')

        assert _tenant_rows(_ACME) == {('codeindex', 'approved'), ('artifacts', 'revoked')}
        assert _tenant_rows(_GLOBEX) == {('artifacts', 'approved')}
        assert not _exists(_GONE, 'organisation_extension_approvals'), 'a detached organisation is not routed to'

    def test_2_the_shared_tables_and_the_choice_are_gone(self, shared):
        assert not _exists(_SHARED, 'organisation_extension_approvals')
        assert not _exists(_SHARED, 'extension_availability')
        assert not _run(
            _SHARED,
            "SELECT 1 FROM information_schema.columns WHERE table_name = 'registered_clients' "
            "AND column_name = 'available_to'",
        )

    def test_3_the_tenant_revision_runs_over_the_copied_table(self, shared):
        command.upgrade(_tenant_cfg(_ACME), 'head')
        command.upgrade(_tenant_cfg(_GLOBEX), 'head')

        assert _tenant_rows(_ACME) == {('codeindex', 'approved'), ('artifacts', 'revoked')}

    def test_4_a_downgrade_copies_them_back(self, shared):
        command.downgrade(shared, '0045')

        assert set(_run(_SHARED, 'SELECT org_id, client_id, state FROM organisation_extension_approvals')) == {
            ('acme', 'codeindex', 'approved'),
            ('acme', 'artifacts', 'revoked'),
            ('globex', 'artifacts', 'approved'),
        }
        assert _run(_SHARED, 'SELECT DISTINCT available_to FROM registered_clients') == [('all',)]

    def test_5_the_tenant_table_goes_with_its_revision(self, shared):
        command.downgrade(_tenant_cfg(_ACME), 't0042')

        assert not _exists(_ACME, 'organisation_extension_approvals')
