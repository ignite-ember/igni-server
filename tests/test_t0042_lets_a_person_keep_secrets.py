"""t0042: `named_secrets` takes the `person` scope; a downgrade deletes a person's and refuses the scope again.

Against a throwaway database built from `alembic_tenant/` alone, like
`test_t0040_gives_every_group_the_main_agent.py`. Skipped when a database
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

_SCRATCH = f'igni_secrets_{uuid.uuid4().hex[:8]}'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def tenant():
    """A tenant database at t0041 holding a group's secret, created and dropped around the module."""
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
        command.upgrade(cfg, 't0041')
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


class TestTheMigration:
    """Ordered: the downgrade runs last."""

    def test_before_it_a_person_is_refused(self, tenant):
        _, engine = tenant

        with pytest.raises(IntegrityError, match='ck_named_secrets_scope'):
            _insert(engine, 'person', 'u-1')

    def test_after_it_a_person_is_taken(self, tenant):
        cfg, engine = tenant

        command.upgrade(cfg, 't0042')
        _insert(engine, 'person', 'u-1')

        assert _scopes(engine) == [('group', 'g-1'), ('person', 'u-1')]

    def test_a_downgrade_deletes_only_a_persons_and_refuses_the_scope_again(self, tenant):
        cfg, engine = tenant

        command.downgrade(cfg, 't0041')

        assert _scopes(engine) == [('group', 'g-1')]
        with pytest.raises(IntegrityError, match='ck_named_secrets_scope'):
            _insert(engine, 'person', 'u-2')
