"""Keep-awake windows: an app holds its workspace awake, and an operator sees and clears it.

A workspace's VM sleeps when nothing needs it, and waking it takes
seconds, so a long build was cut short. An app asks igni server to hold
its VM awake for a window; the deadline travels on the producers feed to
the gateway and on to the node agent, which does not pause or suspend that
VM before the deadline.

The window is bounded (the platform's cap and the profile's own), asking
again extends it, and giving it up lets the VM idle again. Every set and
every clear is in the audit trail, with the workspace and the deadline.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    """A new space's credential is kept encrypted until it is picked up."""
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


class Bot:
    """An app of the organisation, holding its own token."""

    def __init__(self, client, acme: CloudOrg) -> None:
        self.client = client
        self.acme = acme
        self.id = ''
        self.token: dict[str, str] = {}

    async def register(self, name: str = 'Builder') -> Bot:
        app = await self.acme.app(name)
        self.id = app.client_id
        self.token = await self.acme.app_token(app)
        # the app has a workspace on the feed once the feed has been read: its row is
        # made then, the way the gateway's first page makes it
        await self.feed()
        return self

    async def hold(self, seconds: int, expect: int = 200) -> dict:
        response = await self.client.put(
            f'/apps/{self.id}/keep-awake', json={'seconds': seconds}, headers=self.token
        )
        assert response.status_code == expect, response.text
        return dict(response.json()) if response.content else {}

    async def status(self, expect: int = 200) -> dict:
        response = await self.client.get(f'/apps/{self.id}/keep-awake', headers=self.token)
        assert response.status_code == expect, response.text
        return dict(response.json()) if response.content else {}

    async def release(self, expect: int = 204) -> None:
        response = await self.client.delete(f'/apps/{self.id}/keep-awake', headers=self.token)
        assert response.status_code == expect, response.text

    async def declare_space(self, external_id: str = 'cust-1') -> dict:
        response = await self.client.put(f'/apps/{self.id}/spaces/{external_id}', headers=self.token)
        assert response.status_code in (200, 201), response.text
        # the space has a row on the feed once the feed has been read again
        await self.feed()
        return dict(response.json())

    async def hold_space(self, external_id: str, seconds: int, expect: int = 200) -> dict:
        response = await self.client.put(
            f'/apps/{self.id}/spaces/{external_id}/keep-awake',
            json={'seconds': seconds},
            headers=self.token,
        )
        assert response.status_code == expect, response.text
        return dict(response.json()) if response.content else {}

    async def feed(self) -> dict[str, dict]:
        gateway = await platform(self.client)
        response = await self.client.get('/platform/producers', headers=gateway)
        assert response.status_code == 200, response.text
        return {row['producer']['id']: row for row in response.json()['producers']}


async def test_an_app_holds_its_own_vm_awake(client, acme):
    bot = await Bot(client, acme).register()
    held = await bot.hold(1800)
    assert held['producer'] == {'kind': 'app', 'id': bot.id}
    assert held['seconds'] > 1700
    assert held['keep_awake_until']

    # the deadline is on the feed, where the gateway reads it
    feed = await bot.feed()
    assert feed[bot.id]['keep_awake_until'] == held['keep_awake_until']

    # reading it back is the same window
    again = await bot.status()
    assert again['keep_awake_until'] == held['keep_awake_until']

    # and giving it up lets the VM idle again
    await bot.release()
    assert (await bot.status(expect=404))['detail'] == 'No window'
    feed = await bot.feed()
    assert feed[bot.id]['keep_awake_until'] is None


async def test_asking_again_extends_the_window(client, acme):
    bot = await Bot(client, acme).register()
    first = await bot.hold(60)
    second = await bot.hold(3600)
    assert second['keep_awake_until'] > first['keep_awake_until'], 'the later deadline is kept'


async def test_a_window_over_the_cap_is_refused(client, acme):
    bot = await Bot(client, acme).register()
    refused = await bot.hold(86_400, expect=422)
    assert 'cap' in refused.get('detail', ''), refused
    # nothing was held
    assert (await bot.status(expect=404))['detail'] == 'No window'


async def test_an_app_holds_the_vm_of_its_own_space(client, acme):
    bot = await Bot(client, acme).register()
    space = await bot.declare_space('cust-1')
    held = await bot.hold_space('cust-1', 600)
    assert held['producer']['kind'] == 'space'
    assert held['producer']['id'] == space['space_id'], 'the space\'s own id, not the external one'
    feed = await bot.feed()
    assert feed[space['space_id']]['keep_awake_until'] == held['keep_awake_until']


async def test_only_the_app_itself_holds_its_workspace(client, acme):
    bot = await Bot(client, acme).register()
    other = await Bot(client, acme).register('Other')
    # another app may not hold this app's workspace
    response = await client.put(
        f'/apps/{bot.id}/keep-awake', json={'seconds': 60}, headers=other.token
    )
    assert response.status_code == 403, response.text


async def test_an_operator_sees_the_held_workspaces_and_clears_one(client, acme):
    bot = await Bot(client, acme).register()
    space = await bot.declare_space('cust-1')
    held = await bot.hold(1800)
    await bot.hold_space('cust-1', 1800)

    response = await client.get(f'/portal/orgs/{acme.org_id}/keep-awake', headers=acme.admin)
    assert response.status_code == 200, response.text
    workspaces = {w['id']: w for w in response.json()['workspaces']}
    assert set(workspaces) == {bot.id, space['space_id']}, workspaces
    assert workspaces[bot.id]['keep_awake_until'] == held['keep_awake_until']
    assert workspaces[bot.id]['seconds'] > 1700

    # the operator gives one up
    response = await client.delete(
        f'/portal/orgs/{acme.org_id}/producers/app/{bot.id}/keep-awake', headers=acme.admin
    )
    assert response.status_code == 204, response.text
    response = await client.get(f'/portal/orgs/{acme.org_id}/keep-awake', headers=acme.admin)
    assert [w['id'] for w in response.json()['workspaces']] == [space['space_id']]


async def test_an_operator_holds_a_workspace_awake(client, acme):
    bot = await Bot(client, acme).register()
    response = await client.put(
        f'/portal/orgs/{acme.org_id}/producers/app/{bot.id}/keep-awake',
        json={'seconds': 900},
        headers=acme.admin,
    )
    assert response.status_code == 200, response.text
    assert response.json()['seconds'] > 800
    feed = await bot.feed()
    assert feed[bot.id]['keep_awake_until']


async def test_every_set_and_clear_is_audited(client, acme):
    bot = await Bot(client, acme).register()
    await bot.hold(1800)
    rows = audit_rows(target_id=bot.id)
    assert rows, 'the hold is in the audit trail'
    detail = rows[0]['detail']
    assert detail['producer_id'] == bot.id
    assert detail['held'] is True
    assert detail['until']

    await bot.release()
    rows = audit_rows(target_id=bot.id)
    assert rows[0]['detail']['held'] is False, 'the clear is in the audit trail too'
