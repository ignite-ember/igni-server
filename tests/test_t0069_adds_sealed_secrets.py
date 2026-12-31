"""t0069: `named_secrets` takes the `organisation` scope beside `sealed_secrets`; a downgrade takes both away.

Against a throwaway database built from `alembic_tenant/` alone, like
`test_t0042_lets_a_person_keep_secrets.py`. Skipped when a database
cannot be created.
"""

from __future__ import annotations

import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, Engine, text
from sqlalchemy.exc import IntegrityError

from alembic import command

from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_sealed_{uuid.uuid4().hex[:8]}'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def tenant():
    """A tenant database before sealed secrets, holding a group's secret, created and dropped around the module."""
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
        command.upgrade(cfg, 't0068_docchain_ask_spaces')
        _insert(engine, 'group', 'g-1')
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


def _insert(engine: Engine, scope: str, scope_id: str) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                'INSERT INTO named_secrets (id, scope, scope_id, name, value) '
                "VALUES (:id, :scope, :scope_id, 'TOKEN', 'ciphertext')"
            ),
            {'id': str(uuid.uuid4()), 'scope': scope, 'scope_id': scope_id},
        )


def _scopes(engine: Engine) -> list[tuple[str, str]]:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text('SELECT scope, scope_id FROM named_secrets ORDER BY scope'))]



def _count(engine: Engine, table: str) -> int:
    with engine.connect() as conn:
        return int(conn.execute(text(f'SELECT count(*) FROM {table}')).scalar_one())


def test_the_new_scope_and_tables_come_and_go(tenant):
    cfg, engine = tenant
    with pytest.raises(IntegrityError):
        _insert(engine, 'organisation', 'org-1')

    command.upgrade(cfg, 't0069_sealed_secrets')
    _insert(engine, 'organisation', 'org-1')
    assert _count(engine, 'named_secrets') == 2
    assert [_count(engine, table) for table in ('sealed_secrets', 'secret_locks', 'sealed_only_levels')] == [0, 0, 0]
    with engine.begin() as conn:
        conn.execute(
            text(
                'INSERT INTO sealed_secrets (id, scope, scope_id, name, value) '
                "VALUES ('s-1', 'organisation', 'org-1', 'CRM_KEY', 'ciphertext')"
            )
        )
        row = conn.execute(text('SELECT services, addresses, kind FROM sealed_secrets')).one()
    # What a row says when nothing was decided: no service, no system.
    assert tuple(row) == ([], [], 'value')

    command.downgrade(cfg, 't0068_docchain_ask_spaces')
    with engine.connect() as conn:
        assert [r.scope for r in conn.execute(text('SELECT scope FROM named_secrets'))] == ['group']
        assert conn.execute(text("SELECT to_regclass('sealed_secrets')")).scalar_one() is None
    with pytest.raises(IntegrityError):
        _insert(engine, 'organisation', 'org-1')
