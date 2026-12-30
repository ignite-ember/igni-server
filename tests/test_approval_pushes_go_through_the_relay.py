"""SRV-7: an ask's approvers' phones are pushed through igni's push relay, where the deployment opts in.

A phone gives igni server its push token (`PUT /v1/me/devices/{id}/push`), the
device's "relay token". When an ask waits (SRV-5), igni server names each
approver's active phones with a token to the relay, with the organisation's
id and the ask's slug and nothing else, and drops a token the relay says is
gone. Off by default and under `IGNI_AIR_GAPPED`: the route answers 404,
which igni mobile takes to mean no pushes, and the relay hears nothing.

The relay here is a real HTTP server on loopback (`StubPushRelay`), so the
suite's egress guard sees each connection igni server makes for a push.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone
import secrets

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import update

from app.config import settings
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device
from app.services.devices import approval_pushes
from app.services.secrets import decrypt_secret_async, encrypt_secret_async
from tests.conftest import audit_rows
from tests.docchain_asks import (
    android_token,
    apns_token,
    docchain_world,
    fcm_token,
    iphone_token,
    pending,
    phone,
    send_events,
)
from tests.loopback_peers import StubPushRelay

pytestmark = pytest.mark.anyio


@pytest.fixture(autouse=True)
def sealing(monkeypatch):
    """The deployment's key, which the webhook's secret is sealed under."""
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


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
    return await docchain_world(client, 'ada', 'cy', 'ed')


async def _give(client, person, device_id: str, body: dict):
    return await client.put(f'/me/devices/{device_id}/push', json=body, headers=person[1])


async def _kept(world, device_id: str) -> tuple[str | None, str | None, str | None]:
    device = await DevicesDB().get(world['acme'].org_id, device_id)
    assert device is not None
    token = await decrypt_secret_async(device.push_token) if device.push_token else None
    return device.push_provider, token, device.push_environment


class TestAPhoneGivesItsPushToken:
    async def test_an_iphones_token_is_kept_on_the_phone(self, client, world, relay):
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0])
        token = apns_token()

        given = await _give(client, cy, device_id, {'provider': 'apns', 'token': token, 'environment': 'sandbox'})

        assert given.status_code == 204, given.text
        assert await _kept(world, device_id) == ('apns', token, 'sandbox')

    async def test_an_android_phones_token_is_kept_without_an_environment(self, client, world, relay):
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0], platform='android')
        token = fcm_token()

        given = await _give(client, cy, device_id, {'provider': 'fcm', 'token': token})

        assert given.status_code == 204, given.text
        assert await _kept(world, device_id) == ('fcm', token, None)

    async def test_a_new_token_is_audited_by_provider_and_never_by_value(self, client, world, relay):
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0])
        token = apns_token()

        await _give(client, cy, device_id, {'provider': 'apns', 'token': token, 'environment': 'production'})

        (row,) = audit_rows(target_type='device', target_id=device_id)
        assert (row['method'], row['detail']) == ('PUT', {'provider': 'apns', 'environment': 'production'})
        assert token not in str(row)

    async def test_the_same_token_sent_again_each_launch_adds_no_audit_row(self, client, world, relay):
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0])
        body = {'provider': 'apns', 'token': apns_token(), 'environment': 'production'}

        for _ in range(3):
            assert (await _give(client, cy, device_id, body)).status_code == 204
        changed = await _give(client, cy, device_id, {**body, 'token': apns_token()})

        assert changed.status_code == 204
        assert len(audit_rows(target_type='device', target_id=device_id)) == 2

    @pytest.mark.parametrize(
        ('enabled', 'url', 'key', 'air_gapped'),
        [
            (False, 'https://relay.example.com', 'igr_key', False),
            (True, '', 'igr_key', False),
            (True, 'https://relay.example.com', '', False),
            (True, 'https://relay.example.com', 'igr_key', True),
        ],
        ids=['not chosen', 'no address', 'no key', 'air-gapped'],
    )
    async def test_where_pushes_are_off_it_is_404_and_nothing_is_kept(
        self, client, world, monkeypatch, enabled, url, key, air_gapped
    ):
        """igni mobile takes 404 or 405 to mean no pushes."""
        monkeypatch.setattr(settings, 'push_relay_enabled', enabled)
        monkeypatch.setattr(settings, 'push_relay_url', url)
        monkeypatch.setattr(settings, 'push_relay_key', key)
        monkeypatch.setattr(settings, 'igni_air_gapped', air_gapped)
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0])

        given = await _give(client, cy, device_id, {'provider': 'apns', 'token': apns_token()})

        assert given.status_code == 404
        assert given.json()['detail'] == 'This server sends no pushes'
        assert await _kept(world, device_id) == (None, None, None)

    async def test_someone_elses_phone_a_revoked_one_and_none_at_all_are_404(self, client, world, relay):
        org_id, cy, ed = world['acme'].org_id, world['cy'], world['ed']
        eds = await phone(org_id, ed[0])
        revoked = await phone(org_id, cy[0], revoked=True)
        body = {'provider': 'apns', 'token': apns_token()}

        for device_id in (eds, revoked, 'dev_nobody'):
            answer = await _give(client, cy, device_id, body)
            assert answer.status_code == 404, (device_id, answer.text)
            assert answer.json()['detail'] == 'No such phone'
        assert await _kept(world, eds) == (None, None, None)

    @pytest.mark.parametrize(
        'body',
        [
            {'provider': 'apns', 'token': 'not hex, though long enough to pass for a token at a glance'},
            {'provider': 'apns', 'token': 'ab' * 10},
            {'provider': 'fcm', 'token': 'short'},
            {'provider': 'webpush', 'token': 'ab' * 32},
            {'provider': 'apns', 'token': 'ab' * 32, 'environment': 'staging'},
            {'provider': 'apns', 'token': 'ab' * 32, 'title': 'anything else'},
        ],
        ids=['apns words', 'apns short', 'fcm short', 'provider', 'environment', 'another field'],
    )
    async def test_a_token_that_is_not_its_providers_is_refused(self, client, world, relay, body):
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0])

        assert (await _give(client, cy, device_id, body)).status_code == 422
        assert await _kept(world, device_id) == (None, None, None)

    async def test_revoking_the_phone_forgets_its_token(self, client, world, relay):
        cy = world['cy']
        device_id = await phone(world['acme'].org_id, cy[0], push=iphone_token())

        revoked = await client.delete(f'/me/devices/{device_id}', headers=cy[1])

        assert revoked.status_code == 204
        assert await _kept(world, device_id) == (None, None, None)


class TestAnAskPushesItsApprovers:
    async def test_each_approvers_phones_hear_the_organisation_and_the_slug_and_nothing_else(
        self, client, world, relay
    ):
        org_id, ada, cy, ed = world['acme'].org_id, world['ada'], world['cy'], world['ed']
        cys_iphone, cys_pixel, eds_iphone = iphone_token('sandbox'), android_token(), iphone_token()
        await phone(org_id, cy[0], push=cys_iphone)
        await phone(org_id, cy[0], push=cys_pixel, platform='android')
        await phone(org_id, cy[0])  # set up for approvals, but gave no token
        await phone(org_id, cy[0], push=iphone_token(), revoked=True)
        await phone(org_id, ed[0], push=eds_iphone)
        await phone(org_id, ada[0], push=iphone_token())  # whose agent asked: not an approver

        taken = await send_events(client, [pending(1, ada[0], cy[0], ed[0], slug='3fa9c0d2e1b84a7f9c6d0e')])

        assert taken == {'taken': 1, 'repeats': 0}
        (push,) = relay.pushes()
        assert push.headers['authorization'] == f'Bearer {settings.push_relay_key}'
        body = relay.bodies()[0]
        assert set(body) == {'org', 'slug', 'to'}
        assert (body['org'], body['slug']) == (org_id, '3fa9c0d2e1b84a7f9c6d0e')
        assert sorted(body['to'], key=lambda p: p['token']) == sorted(
            [
                {'provider': 'apns', 'token': cys_iphone.token, 'environment': 'sandbox'},
                {'provider': 'fcm', 'token': cys_pixel.token},
                {'provider': 'apns', 'token': eds_iphone.token, 'environment': 'production'},
            ],
            key=lambda p: p['token'],
        )

    async def test_the_same_version_sent_again_pushes_nobody_twice(self, client, world, relay):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        await phone(org_id, cy[0], push=iphone_token())

        await send_events(client, [pending(1, ada[0], cy[0])])
        await send_events(client, [pending(2, ada[0], cy[0])])

        assert len(relay.pushes()) == 1

    async def test_a_later_version_waiting_is_pushed_again(self, client, world, relay):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        await phone(org_id, cy[0], push=iphone_token())

        await send_events(client, [pending(1, ada[0], cy[0])])
        await send_events(client, [pending(2, ada[0], cy[0], n=2)])

        assert len(relay.pushes()) == 2

    async def test_a_token_the_relay_says_is_gone_is_dropped_and_not_pushed_again(self, client, world, relay):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        gone, kept = iphone_token(), iphone_token()
        gone_phone = await phone(org_id, cy[0], push=gone)
        kept_phone = await phone(org_id, cy[0], push=kept)
        relay.outcomes[gone.token] = 'gone'

        await send_events(client, [pending(1, ada[0], cy[0], slug='ask-1')])
        await send_events(client, [pending(2, ada[0], cy[0], slug='ask-2')])

        assert await _kept(world, gone_phone) == (None, None, None)
        assert await _kept(world, kept_phone) == ('apns', kept.token, 'production')
        first, second = relay.bodies()
        assert {p['token'] for p in first['to']} == {gone.token, kept.token}
        assert {p['token'] for p in second['to']} == {kept.token}

    async def test_a_failed_push_keeps_the_token(self, client, world, relay):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        token = iphone_token()
        device_id = await phone(org_id, cy[0], push=token)
        relay.outcomes[token.token] = 'failed'

        await send_events(client, [pending(1, ada[0], cy[0])])

        assert await _kept(world, device_id) == ('apns', token.token, 'production')

    async def test_a_gone_token_the_phone_has_replaced_since_is_kept(self, world):
        """The relay's answer is about the token it was sent, not about whatever the phone holds now."""
        org_id, cy = world['acme'].org_id, world['cy']
        device_id = await phone(org_id, cy[0], push=iphone_token())
        newer = iphone_token()
        (stale,) = await DevicesDB().push_targets(org_id, [cy[0]])
        await DevicesDB().give_push_token(
            org_id, user_id=cy[0], device_id=device_id, push=newer, at=datetime.now(timezone.utc)
        )

        dropped = await DevicesDB().drop_push_token(org_id, device_id=device_id, token=stale.token)

        assert dropped is False
        assert await _kept(world, device_id) == ('apns', newer.token, 'production')

    async def test_more_phones_than_the_relay_takes_at_once_go_in_several_calls(
        self, client, world, relay, monkeypatch
    ):
        monkeypatch.setattr(approval_pushes, 'BATCH', 2)
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        for _ in range(5):
            await phone(org_id, cy[0], push=iphone_token())

        await send_events(client, [pending(1, ada[0], cy[0])])

        assert [len(body['to']) for body in relay.bodies()] == [2, 2, 1]

    async def test_a_revoked_phone_is_not_pushed_even_were_its_token_still_kept(self, client, world, relay):
        """Revoking forgets the token; the push also skips a revoked phone on its own, so a
        revocation path that forgot to would still not reach the phone."""
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        kept = iphone_token()
        device_id = await phone(org_id, cy[0], revoked=True)
        devices = DevicesDB()
        async with devices.session_scope(org_id) as session:
            await session.execute(
                update(Device)
                .where(Device.id == device_id)
                .values(
                    push_provider='apns',
                    push_token=await encrypt_secret_async(kept.token),
                    push_environment='production',
                )
            )

        await send_events(client, [pending(1, ada[0], cy[0])])

        assert relay.requests == []

    async def test_a_push_that_breaks_leaves_the_notice_standing_and_logs_only_what_broke(
        self, client, world, relay, monkeypatch, caplog
    ):
        """An error's message can carry a token, so only its type is logged."""
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        token = iphone_token()
        await phone(org_id, cy[0], push=token)

        async def broken(self, org_id, user_ids):
            raise RuntimeError(f'could not read {token.token}')

        monkeypatch.setattr(DevicesDB, 'push_targets', broken)

        taken = await send_events(client, [pending(1, ada[0], cy[0])])

        assert taken == {'taken': 1, 'repeats': 0}
        assert [row['kind'] for row in await _listed(client, cy)] == ['approval']
        assert 'Pushing an ask failed (RuntimeError' in caplog.text
        assert token.token not in caplog.text

    @pytest.mark.parametrize('status', [401, 503])
    async def test_a_relay_that_refuses_or_is_down_leaves_the_notice_standing(self, client, world, relay, status):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        device_id = await phone(org_id, cy[0], push=iphone_token())
        relay.status = status

        taken = await send_events(client, [pending(1, ada[0], cy[0])])

        assert taken == {'taken': 1, 'repeats': 0}
        assert [row['kind'] for row in await _listed(client, cy)] == ['approval']
        assert (await _kept(world, device_id))[1] is not None

    async def test_a_relay_out_of_reach_leaves_the_notice_standing(self, client, world, relay, monkeypatch):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        await phone(org_id, cy[0], push=iphone_token())
        with StubPushRelay() as closed:
            url = closed.url
        monkeypatch.setattr(settings, 'push_relay_url', url)

        taken = await send_events(client, [pending(1, ada[0], cy[0])])

        assert taken == {'taken': 1, 'repeats': 0}
        assert [row['kind'] for row in await _listed(client, cy)] == ['approval']

    @pytest.mark.parametrize(
        ('setting', 'value'),
        [('push_relay_enabled', False), ('push_relay_url', ''), ('push_relay_key', ''), ('igni_air_gapped', True)],
        ids=['not chosen', 'no address', 'no key', 'air-gapped'],
    )
    async def test_where_pushes_are_off_the_relay_hears_nothing(
        self, client, world, relay, monkeypatch, setting, value
    ):
        org_id, ada, cy = world['acme'].org_id, world['ada'], world['cy']
        await phone(org_id, cy[0], push=iphone_token())
        monkeypatch.setattr(settings, setting, value)

        await send_events(client, [pending(1, ada[0], cy[0])])

        assert relay.requests == []
        assert [row['kind'] for row in await _listed(client, cy)] == ['approval']


async def _listed(client, person) -> list[dict]:
    response = await client.get('/notifications', headers=person[1])
    assert response.status_code == 200, response.text
    return response.json()['notifications']
