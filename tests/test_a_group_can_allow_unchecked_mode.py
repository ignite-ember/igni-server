"""A group's admin can allow igni's `unchecked` mode: every tool call runs, with no check at all.

`org_groups.allow_unchecked` is off for every group until an org admin
turns it on with the group PATCH — on the Default group too. The change
is audited with what it was. It rides the signed pack as
`allow_unchecked: true`, and only then: a pack that does not allow it is
byte-for-byte what it was before the switch existed, so igni-core reads
its absence as "refused".
"""

from __future__ import annotations

import base64
import json

from cryptography.fernet import Fernet
import jwt
import pytest

from app.config import settings
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio


@pytest.fixture(autouse=True)
def _encryption_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _patch(client, acme: CloudOrg, group_id: str, **body: object):
    return await client.patch(f'/portal/groups/{group_id}', json=body, headers=acme.admin)


async def _default_group(client, acme: CloudOrg) -> dict:
    groups = (await client.get('/portal/groups', headers=acme.admin)).json()['groups']
    return next(group for group in groups if group['is_default'])


def _segment(token: str, index: int) -> dict:
    raw = token.split('.')[index]
    return dict(json.loads(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4))))


async def _signed_policy(client, session: dict) -> tuple[dict, dict]:
    body = (await client.get('/portal/me/group/pack', headers=session)).json()
    signed = body.pop('signed_pack')
    published = (await client.get('http://test/.well-known/jwks.json')).json()
    key = next(k for k in published['keys'] if k['kid'] == _segment(signed, 0)['kid'])
    claims = jwt.decode(signed, jwt.PyJWK(key), algorithms=['RS256'], options={'verify_aud': False})
    return body, claims['policy']


class TestTheSwitch:
    async def test_it_is_off_for_a_new_group(self, client, acme):
        legal = await acme.group('Legal')

        read = (await client.get(f'/portal/groups/{legal}', headers=acme.admin)).json()

        assert read['allow_unchecked'] is False

    async def test_the_admin_turns_it_on_and_off(self, client, acme):
        legal = await acme.group('Legal')

        on = await _patch(client, acme, legal, allow_unchecked=True)
        listed = (await client.get('/portal/groups', headers=acme.admin)).json()['groups']
        off = await _patch(client, acme, legal, allow_unchecked=False)

        assert on.status_code == 200, on.text
        assert on.json()['allow_unchecked'] is True
        assert [g['allow_unchecked'] for g in listed if g['id'] == legal] == [True]
        assert off.json()['allow_unchecked'] is False

    async def test_another_edit_leaves_it_alone(self, client, acme):
        legal = await acme.group('Legal')
        await _patch(client, acme, legal, allow_unchecked=True)

        renamed = await _patch(client, acme, legal, name='Legal team', mode='cloud')

        assert renamed.json()['allow_unchecked'] is True

    async def test_a_non_boolean_is_refused(self, client, acme):
        legal = await acme.group('Legal')

        assert (await _patch(client, acme, legal, allow_unchecked='sometimes')).status_code == 422
        assert (await client.get(f'/portal/groups/{legal}', headers=acme.admin)).json()['allow_unchecked'] is False

    async def test_a_member_cannot_set_it(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)

        refused = await client.patch(f'/portal/groups/{legal}', json={'allow_unchecked': True}, headers=session)

        assert refused.status_code == 403
        assert (await client.get(f'/portal/groups/{legal}', headers=acme.admin)).json()['allow_unchecked'] is False

    async def test_a_copy_starts_with_it_off(self, client, acme):
        legal = await acme.group('Legal')
        await _patch(client, acme, legal, allow_unchecked=True)

        copy = await client.post(f'/portal/groups/{legal}/copy', json={'name': 'Legal 2'}, headers=acme.admin)

        assert copy.status_code == 201, copy.text
        assert copy.json()['allow_unchecked'] is False


class TestTheDefaultGroup:
    async def test_takes_it(self, client, acme):
        default = await _default_group(client, acme)

        changed = await _patch(client, acme, default['id'], allow_unchecked=True, mode='cloud')

        assert changed.status_code == 200, changed.text
        assert changed.json()['allow_unchecked'] is True

    async def test_takes_nothing_else_with_it(self, client, acme):
        default = await _default_group(client, acme)

        refused = await _patch(client, acme, default['id'], allow_unchecked=True, name='Everyone')

        assert refused.status_code == 409
        assert (await _default_group(client, acme))['allow_unchecked'] is False


class TestTheAudit:
    async def test_a_change_names_what_it_was(self, client, acme):
        legal = await acme.group('Legal')

        await _patch(client, acme, legal, allow_unchecked=True)
        await _patch(client, acme, legal, allow_unchecked=True)
        await _patch(client, acme, legal, allow_unchecked=False)

        rows = [r for r in audit_rows(actor_user_id=acme.admin_id) if r['method'] == 'PATCH']
        assert [r['detail'] for r in reversed(rows)] == [
            {'allow_unchecked': {'from': 'false', 'to': 'true'}},
            None,
            {'allow_unchecked': {'from': 'true', 'to': 'false'}},
        ]


class TestThePack:
    async def test_a_pack_that_does_not_allow_it_does_not_name_it(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)

        body, policy = await _signed_policy(client, session)

        assert 'allow_unchecked' not in body
        assert 'allow_unchecked' not in policy

    async def test_turned_on_the_signed_pack_carries_it_after_the_mode(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        etag = (await client.get('/portal/me/group/pack', headers=session)).headers['etag']

        await _patch(client, acme, legal, allow_unchecked=True)
        again = await client.get('/portal/me/group/pack', headers={**session, 'If-None-Match': etag})
        body, policy = await _signed_policy(client, session)

        assert again.status_code == 200
        assert policy['allow_unchecked'] is True
        assert list(policy)[-2:] == ['allow_unchecked', 'workspace']
        assert policy == body

    async def test_another_group_s_switch_does_not_reach_this_pack(self, client, acme):
        legal = await acme.group('Legal')
        ops = await acme.group('Ops')
        _, session = await acme.person('ada@acme.com', legal)

        await _patch(client, acme, ops, allow_unchecked=True)
        _, policy = await _signed_policy(client, session)

        assert 'allow_unchecked' not in policy
