"""Migration 0036: every service approved today stays approved in every organisation that exists today.

A new organisation starts with none approved; pending, revoked, platform and
app registrations are carried over nowhere. Run in a scratch database of its own.
"""

from __future__ import annotations

import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, text

from alembic import command

from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_orgext_{uuid.uuid4().hex[:8]}'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def scratch_db():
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


def _run(sql: str, **binds: object) -> list[tuple[object, ...]]:
    engine = create_engine(_url(_SCRATCH))
    try:
        with engine.begin() as conn:
            result = conn.execute(text(sql), binds)
            return [tuple(row) for row in result.all()] if result.returns_rows else []
    finally:
        engine.dispose()


def _org(org_id: str) -> None:
    _run(
        'INSERT INTO organizations (id, slug, display_name, owner_user_id, created_at, updated_at) '
        "VALUES (:id, :id, :id, 'owner', now(), now())",
        id=org_id,
    )


def _client(client_id: str, *, kind: str, state: str, org_id: str | None = None) -> None:
    _run(
        'INSERT INTO registered_clients '
        '(client_id, kind, name, base_url, redirect_uris, jwks, thumbprint, state, created_at, org_id) '
        "VALUES (:id, :kind, :id, '', '[]'::jsonb, '{}'::jsonb, :id, :state, now(), :org)",
        id=client_id,
        kind=kind,
        state=state,
        org=org_id,
    )


def _approvals() -> set[tuple[object, ...]]:
    return set(_run('SELECT org_id, client_id, state, decided_by_user_id FROM organisation_extension_approvals'))


def test_existing_organisations_keep_only_the_services_approved_for_the_server(scratch_db):
    command.upgrade(scratch_db, '0035')
    _org('acme')
    _org('globex')
    _client('codeindex', kind='service', state='approved')
    _client('artifacts', kind='service', state='approved')
    _client('waiting', kind='service', state='pending')
    _client('gone', kind='service', state='revoked')
    _client('gateway', kind='platform', state='approved')
    _client('bot', kind='app', state='approved', org_id='acme')

    command.upgrade(scratch_db, '0036')

    assert _approvals() == {
        ('acme', 'codeindex', 'approved', None),
        ('acme', 'artifacts', 'approved', None),
        ('globex', 'codeindex', 'approved', None),
        ('globex', 'artifacts', 'approved', None),
    }

    _org('initech')
    assert not [row for row in _approvals() if row[0] == 'initech']

    command.downgrade(scratch_db, '0035')
    assert not _run("SELECT 1 FROM pg_tables WHERE tablename = 'organisation_extension_approvals'")
    # 0046 moves the approvals into each organisation's own database, past what this reads.
    command.upgrade(scratch_db, '0045')
    assert {row[0] for row in _approvals()} == {'acme', 'globex', 'initech'}
