"""t0040: every existing group gets the shipped main agent; a downgrade takes it away.

Against a throwaway database built from `alembic_tenant/` alone, like
`test_an_existing_default_group_is_brought_to_what_igni_ships.py`.
Skipped when a database cannot be created.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, Engine, text

from alembic import command

from app.services.portal.main_agent_seed import MAIN_AGENT_FILE
from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_main_{uuid.uuid4().hex[:8]}'
_LONG_AGO = datetime(2026, 10, 1, tzinfo=timezone.utc)
_THEIR_IGNI = '---\nname: igni\n---\nAn admin’s own agent of that name.\n'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def tenant():
    """A tenant database at t0039 holding three groups, created and dropped around the module."""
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
        command.upgrade(cfg, 't0039')
        with engine.begin() as conn:
            for group_id, is_default in (('default', True), ('legal', False), ('theirs', False)):
                conn.execute(
                    text(
                        'INSERT INTO org_groups (id, org_id, name, is_default, created_by_user_id, created_at, '
                        "updated_at) VALUES (:id, 'org-1', :id, :is_default, 'admin-1', :at, :at)"
                    ),
                    {'id': group_id, 'is_default': is_default, 'at': _LONG_AGO},
                )
            conn.execute(
                text(
                    'INSERT INTO org_group_entries (id, group_id, kind, entry_name, content, content_type, enabled, '
                    "created_at, updated_at) VALUES ('mine', 'theirs', 'agents', 'igni', :content, 'markdown', true, "
                    ':at, :at)'
                ),
                {'content': _THEIR_IGNI, 'at': _LONG_AGO},
            )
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


def _mains(engine: Engine) -> dict[str, str]:
    with engine.connect() as conn:
        rows = conn.execute(text('SELECT group_id, content FROM org_group_entries WHERE is_main')).all()
    return {row.group_id: row.content for row in rows}


def _igni_rows(engine: Engine) -> int:
    with engine.connect() as conn:
        return conn.execute(text("SELECT count(*) FROM org_group_entries WHERE entry_name = 'igni'")).scalar_one()


class TestTheUpgrade:
    """Ordered: the downgrade runs last."""

    def test_every_group_gets_the_shipped_main_agent(self, tenant):
        cfg, engine = tenant

        command.upgrade(cfg, 't0040')

        shipped = MAIN_AGENT_FILE.read_text(encoding='utf-8')
        assert _mains(engine) == {'default': shipped, 'legal': shipped}

    def test_an_admins_own_igni_agent_is_kept_and_left_unmarked(self, tenant):
        _, engine = tenant
        with engine.connect() as conn:
            row = conn.execute(text("SELECT content, is_main FROM org_group_entries WHERE id = 'mine'")).one()

        assert (row.content, row.is_main) == (_THEIR_IGNI, False)

    def test_a_downgrade_takes_only_the_main_agents_away(self, tenant):
        cfg, engine = tenant

        command.downgrade(cfg, 't0039')

        assert _igni_rows(engine) == 1
