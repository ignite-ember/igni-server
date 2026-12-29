"""A phone's push token is stored sealed, as igni server's other credentials are (SRV-7).

The token is where Apple's or Google's push service reaches the phone. It
is kept in `devices.push_token` sealed with `encrypt_secret_async`, walked by
`tools/rotate_secret_key.py`, and opened only to hand it to igni's push relay
and to compare it with the one a phone gives again. A token stored before
then, in plain text, is dropped by `t0066`, and the phone gives it again.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone
import importlib.util
from pathlib import Path
import secrets
import uuid

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, text, update

from alembic import command

from app.config import settings
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device
from app.services.secrets import decrypt_secret_async
from tests.cloud_world import CloudOrg
from tests.conftest import TEST_DB_URL_SYNC
from tests.docchain_asks import docchain_world, iphone_token, pending, phone, send_events
from tests.loopback_peers import StubPushRelay

_SCRATCH = f'igni_push_{uuid.uuid4().hex[:8]}'
_MIGRATION = (
    Path(__file__).resolve().parents[1] / 'alembic_tenant' / 'versions' / 't0066_a_phones_push_token_is_sealed.py'
)


@pytest.fixture
def relay(monkeypatch) -> Iterator[StubPushRelay]:
    """igni's push relay on loopback, and the deployment opted in with its key."""
    with StubPushRelay() as stub:
        monkeypatch.setattr(settings, 'push_relay_enabled', True)
        monkeypatch.setattr(settings, 'push_relay_url', stub.url)
        monkeypatch.setattr(settings, 'push_relay_key', 'igr_' + secrets.token_urlsafe(32))
        monkeypatch.setattr(settings, 'igni_air_gapped', False)
        yield stub


@pytest.fixture
async def world(client) -> dict:
    return await docchain_world(client, 'ada', 'cy')


async def _stored(org_id: str, device_id: str) -> str | None:
    """What the column holds, read past the model."""
    devices = DevicesDB()
    async with devices.session_scope(org_id) as session:
        row = await session.execute(text('SELECT push_token FROM devices WHERE id = :id'), {'id': device_id})
        return row.scalar_one()


class TestTheColumnHoldsNoPlainText:
    async def test_a_given_token_is_stored_sealed_and_opens_to_itself(self, client, world, relay: StubPushRelay):
        org_id, cy = world['acme'].org_id, world['cy']
        device_id = await phone(org_id, cy[0])
        token = iphone_token()

        given = await client.put(f'/me/devices/{device_id}/push', json=token.model_dump(), headers=cy[1])

        assert given.status_code == 204, given.text
        stored = await _stored(org_id, device_id)
        assert stored is not None and token.token not in stored, 'the token is not stored as itself'
        assert await decrypt_secret_async(stored) == token.token

    async def test_the_same_token_given_again_is_no_change_though_sealed_anew(self, world):
        org_id, cy = world['acme'].org_id, world['cy']
        token = iphone_token()
        device_id = await phone(org_id, cy[0], push=token)
        first = await _stored(org_id, device_id)

        again = await DevicesDB().give_push_token(
            org_id, user_id=cy[0], device_id=device_id, push=token, at=datetime.now(timezone.utc)
        )

        assert again is False, 'compared opened, not as ciphertext'
        assert await _stored(org_id, device_id) != first, 'each sealing differs, so no query can match it'

    async def test_the_relay_is_given_the_token_opened(self, client, world, relay: StubPushRelay):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        token = iphone_token()
        await phone(org_id, cy[0], push=token)

        await send_events(client, [pending(1, ada[0], cy[0])])

        [body] = relay.bodies()
        assert body['to'] == [{'provider': 'apns', 'token': token.token, 'environment': 'production'}]

    async def test_a_gone_token_is_dropped_though_stored_sealed(self, client, world, relay: StubPushRelay):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        token = iphone_token()
        device_id = await phone(org_id, cy[0], push=token)
        relay.outcomes[token.token] = 'gone'

        await send_events(client, [pending(1, ada[0], cy[0])])

        assert await _stored(org_id, device_id) is None

    async def test_a_token_that_will_not_open_is_not_pushed_and_breaks_nothing(self, world):
        org_id, cy = world['acme'].org_id, world['cy']
        device_id = await phone(org_id, cy[0], push=iphone_token())
        reachable = await phone(org_id, cy[0], push=iphone_token())
        devices = DevicesDB()
        async with devices.session_scope(org_id) as session:
            await session.execute(update(Device).where(Device.id == device_id).values(push_token='not-a-sealed-token'))

        targets = await devices.push_targets(org_id, [cy[0]])

        assert [t.device_id for t in targets] == [reachable]


class TestTheExportSaysATokenIsHeldNotWhatItIs:
    async def test_a_persons_export_names_the_service_and_never_the_token(self, client):
        acme = await CloudOrg(client).create()
        cy = await acme.person('cy@acme.com')
        token = iphone_token()
        await phone(acme.org_id, cy[0], push=token)

        response = await client.post('/portal/subject-access', headers=acme.admin, json={'email': 'cy@acme.com'})

        assert response.status_code == 200, response.text
        assert token.token not in response.text, 'neither opened nor sealed'
        [device] = response.json()['sections']['things_they_created']['devices']
        assert (device['push_provider'], device['push_environment']) == ('apns', 'production')
        assert device['push_token_at'] is not None
        assert 'push_token' not in device
        assert 'devices.push_token' in response.json()['withheld']


# ── A token stored before it was sealed ───────────────────────────


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def tenant():
    """A tenant database at t0065, created and dropped around the module."""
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


def test_the_migration_is_the_one_after_the_tokens_column():
    spec = importlib.util.spec_from_file_location('t0066_sealed', _MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert (module.revision, module.down_revision) == ('t0066_push_token_sealed', 't0065_device_push')


def test_a_plain_text_token_from_before_is_dropped_and_the_phone_kept(tenant):
    cfg, engine = tenant
    command.upgrade(cfg, 't0065_device_push')
    with engine.begin() as conn:
        for device_id, token in (('dev-plain', 'a-plain-apns-token'), ('dev-none', None)):
            conn.execute(
                text(
                    'INSERT INTO devices (id, user_id, platform, name, attestation, attested, security_level, '
                    'created_at, push_provider, push_token, push_environment, push_token_at) VALUES '
                    "(:id, 'u-cy', 'ios', 'iPhone', 'apple-app-attest', true, 'app-attest', now(), "
                    ':provider, :token, :environment, :at)'
                ),
                {
                    'id': device_id,
                    'token': token,
                    'provider': 'apns' if token else None,
                    'environment': 'production' if token else None,
                    'at': datetime.now(timezone.utc) if token else None,
                },
            )

    command.upgrade(cfg, 't0066_push_token_sealed')

    with engine.connect() as conn:
        rows = conn.execute(
            text('SELECT id, push_provider, push_token, push_environment, push_token_at FROM devices ORDER BY id')
        ).all()
    assert [tuple(r) for r in rows] == [
        ('dev-none', None, None, None, None),
        ('dev-plain', None, None, None, None),
    ], 'the phone stays; where the relay reached it goes, until it gives its token again'
