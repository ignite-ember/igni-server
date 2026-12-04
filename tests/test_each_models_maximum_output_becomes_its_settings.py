"""Migration 0045: each model's maximum output becomes its settings, and back.

Runs against a throwaway database of its own, like `test_migration_round_trip.py`,
and is skipped where a database cannot be created.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, text

from alembic import command

from tests.conftest import TEST_DB_URL_SYNC

_SCRATCH = f'igni_model_settings_{uuid.uuid4().hex[:8]}'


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


def _seed(node_id: str, column: str, value: list[dict]) -> None:
    now = datetime.now(timezone.utc)
    _run(
        f'INSERT INTO inference_nodes (id, node_id, base_url, models, auth, {column}, created_at, updated_at) '
        "VALUES (:i, :nid, 'http://gpu:8000/v1', '[\"a\", \"b\"]', 'none', CAST(:v AS jsonb), :n, :n)",
        i=str(uuid.uuid4()),
        nid=node_id,
        v=json.dumps(value),
        n=now,
    )


def _stored(node_id: str, column: str) -> list[dict]:
    (row,) = _run(f'SELECT {column} FROM inference_nodes WHERE node_id = :nid', nid=node_id)
    return row[0]


class TestTheMigration:
    """Ordered: each step leaves the database where the next needs it."""

    def test_1_a_models_maximum_output_is_kept_as_its_setting(self, config):
        command.upgrade(config, '0044')
        _seed('limited', 'model_max_output_tokens', [{'model': 'b', 'max_output_tokens': 4096}])
        _seed('unlimited', 'model_max_output_tokens', [])

        command.upgrade(config, '0045')

        assert _stored('limited', 'model_settings') == [
            {'model': 'b', 'enabled': None, 'multimodal': None, 'max_output_tokens': 4096, 'max_concurrent': None}
        ]
        assert _stored('unlimited', 'model_settings') == []

    def test_2_downgrading_keeps_only_the_maximum_outputs(self, config):
        _seed(
            'switched',
            'model_settings',
            [
                {'model': 'a', 'enabled': False, 'multimodal': None, 'max_output_tokens': None, 'max_concurrent': 2},
                {'model': 'b', 'enabled': None, 'multimodal': True, 'max_output_tokens': 8192, 'max_concurrent': None},
            ],
        )

        command.downgrade(config, '0044')

        assert _stored('limited', 'model_max_output_tokens') == [{'model': 'b', 'max_output_tokens': 4096}]
        assert _stored('switched', 'model_max_output_tokens') == [{'model': 'b', 'max_output_tokens': 8192}]
        assert _stored('unlimited', 'model_max_output_tokens') == []

    def test_3_upgrading_again_brings_them_back(self, config):
        command.upgrade(config, '0045')

        assert _stored('switched', 'model_settings') == [
            {'model': 'b', 'enabled': None, 'multimodal': None, 'max_output_tokens': 8192, 'max_concurrent': None}
        ]
