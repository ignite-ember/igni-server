"""t0070 and 0057: every change that decides whether a service's functions run marks the service for Fleet's feed.

Against a throwaway database built from `alembic_tenant/` alone, like
`test_t0069_adds_sealed_secrets.py`. Skipped when a database cannot be created.
"""

from __future__ import annotations

import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, Engine, text

from alembic import command

from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_functions_{uuid.uuid4().hex[:8]}'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def tenant():
    """A tenant database before functions, created and dropped around the module."""
    admin = create_engine(_url('postgres'), isolation_level='AUTOCOMMIT')
    try:
        with admin.connect() as conn:
            conn.execute(text(f'CREATE DATABASE {_SCRATCH}'))
    except Exception as exc:  # pragma: no cover - environment dependent
        admin.dispose()
        pytest.skip(f'cannot create a scratch database here: {type(exc).__name__}: {exc}')

    cfg = Config()
    cfg.set_main_option('script_location', 'alembic_tenant')
    cfg.set_main_option('sqlalchemy.url', _url(_SCRATCH))
    engine = create_engine(_url(_SCRATCH))
    try:
        command.upgrade(cfg, 't0069_sealed_secrets')
        yield cfg, engine
    finally:
        engine.dispose()
        with admin.connect() as conn:
            conn.execute(
                text(
                    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
                    f"WHERE datname = '{_SCRATCH}' AND pid <> pg_backend_pid()"
                )
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH}'))
        admin.dispose()


def _marked(engine: Engine, change: str) -> bool:
    """Whether the change marks the service, from none marked."""
    with engine.begin() as conn:
        conn.execute(text('DELETE FROM function_feed_marks'))
        conn.execute(text(change))
        return list(conn.execute(text('SELECT client_id FROM function_feed_marks')).scalars()) == ['svc']


def test_each_change_that_matters_marks_the_service_and_no_other_does(tenant):
    cfg, engine = tenant
    command.upgrade(cfg, 't0070_service_functions')
    added = (
        'INSERT INTO service_functions (client_id, sha256, name, manifest, content, size, state, uploaded_at) '
        "VALUES ('svc', 'abc', 'finance', '{}', 'x', 1, 'uploaded', now())"
    )
    approved = (
        'INSERT INTO organisation_extension_approvals (client_id, state, decided_at) '
        "VALUES ('svc', 'approved', now())"
    )
    changes = [
        (added, True),
        ("UPDATE service_functions SET state = 'ready'", False),
        ('UPDATE service_functions SET uploaded_at = now()', True),
        ('UPDATE service_functions SET removed_at = now()', True),
        ('DELETE FROM service_functions', True),
        ("INSERT INTO service_function_rules (client_id, stopped) VALUES ('svc', true)", True),
        ("UPDATE service_function_rules SET addresses = '[]'", False),
        ('UPDATE service_function_rules SET stopped = false', True),
        (approved, True),
        ("UPDATE organisation_extension_approvals SET state = 'revoked'", True),
        ('UPDATE organisation_extension_approvals SET decided_at = now()', False),
    ]
    assert [(change, _marked(engine, change)) for change, _ in changes] == changes


def test_a_downgrade_leaves_nothing_behind(tenant):
    cfg, engine = tenant
    command.downgrade(cfg, 't0069_sealed_secrets')
    with engine.begin() as conn:
        for table in ('service_functions', 'service_function_rules', 'function_feed_marks'):
            assert conn.execute(text(f"SELECT to_regclass('{table}')")).scalar_one() is None
        conn.execute(text("UPDATE organisation_extension_approvals SET state = 'approved'"))
