"""An organisation's own database: its models and `alembic_tenant/` describe the same schema.

The shared plane has `test_model_migration_parity.py`; this is the same check
for the tenant plane, run in a scratch database migrated to the tenant head.
"""

from __future__ import annotations

import uuid

from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
import pytest
from sqlalchemy import create_engine, text

from alembic import command

from app.db.sql.models import load_all_models, TenantBase
from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_tparity_{uuid.uuid4().hex[:8]}'


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def differences():
    admin = create_engine(_url('postgres'), isolation_level='AUTOCOMMIT')
    try:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH}'))
            conn.execute(text(f'CREATE DATABASE {_SCRATCH}'))
    except Exception as exc:  # pragma: no cover - environment dependent
        admin.dispose()
        pytest.skip(f'cannot create a scratch database here: {type(exc).__name__}: {exc}')
    try:
        cfg = Config()
        cfg.set_main_option('script_location', 'alembic_tenant')
        cfg.set_main_option('sqlalchemy.url', _url(_SCRATCH))
        command.upgrade(cfg, 'head')
        load_all_models()
        engine = create_engine(_url(_SCRATCH))
        try:
            with engine.connect() as conn:
                context = MigrationContext.configure(conn, opts={'compare_type': True, 'compare_server_default': True})
                yield compare_metadata(context, TenantBase.metadata)
        finally:
            engine.dispose()
    finally:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH} WITH (FORCE)'))
        admin.dispose()


def test_the_tenant_models_describe_the_migrated_schema_exactly(differences):
    assert differences == [], '\n'.join(f'  {d}' for d in differences)
