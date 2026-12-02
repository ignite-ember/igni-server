"""An app an org admin puts in a group gets that group's environment in place of its own.

While assigned, the app's VM gets exactly what a person in the group gets:
the group's signed pack (agents, hooks, MCP servers, policy, mode, run
limits), its VM profile and its default model. Its own profile and
extension list are kept and apply again once it is out of the group
(`docs/service-identity.md` §11). A group that runs igni only locally is
refused at assignment; one that switches to local after makes the app
inactive with the people's reason. Deleting the group takes the app out.
A space has its app's group, signed for the space.
"""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

from cryptography.fernet import Fernet
import jwt
import pytest

from app.api.base_v1.schema.chat import CompletionUsage
from app.config import settings
from app.security.producer import ProducerRef
from app.services.ai.backend import BackendLease
from app.services.ai.chat.schemas import UpstreamCompletion
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.cloud.vm_profiles import VmProfiles
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows, auth_header

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'
AGENT = '---\nname: reviewer\ndescription: reviews\n---\nbody'
HOOK = '{"event": "PreToolUse", "command": "echo legal"}'
MCP = '{"command": "legal-mcp"}'
BROWSER = {
    'name': 'Browser',
    'memory_mib': 4096,
    'vcpus': 2,
    'idle_before_pause_s': 600,
    'packages': {'apt': ['chromium'], 'pip': [], 'npm': []},
    'setup_script': None,
}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture(autouse=True)
def served_models(monkeypatch):
    """A pool serving a base model and one adapter, so a group may pin the adapter."""

    async def _list(self, *, org_id):
        return [('igni-1.0-27b', 'http://gpu-01:8000/v1'), ('legal-reviewer', 'http://gpu-01:8000/v1')]

    monkeypatch.setattr('app.services.ai.backend_pool.InferenceBackendPool.list_available_models', _list)


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _legal(client, acme: CloudOrg) -> str:
    """A group with an agent, a hook and an MCP server."""
    legal = await acme.group('Legal')
    for kind, name, content, content_type in (
        ('agents', 'reviewer', AGENT, 'markdown'),
        ('hooks', 'pre-tool', HOOK, 'json'),
        ('mcps', 'legal-mcp', MCP, 'json'),
    ):
        response = await client.post(
            f'/portal/groups/{legal}/entries',
            json={'kind': kind, 'entry_name': name, 'content': content, 'content_type': content_type},
            headers=acme.admin,
        )
        assert response.status_code in (200, 201), response.text
    return legal


async def _assign(client, acme: CloudOrg, app_id: str, group_id: str | None):
    return await client.patch(f'/portal/apps/{app_id}', json={'group_id': group_id}, headers=acme.admin)


async def _pack(client, headers: dict[str, str]) -> dict:
    response = await client.get('/portal/me/group/pack', headers=headers)
    assert response.status_code == 200, response.text
    return dict(response.json())


async def _claims(client, signed: str) -> dict:
    """The signed pack's claims, verified against the published keys."""
    kid = jwt.get_unverified_header(signed)['kid']
    published = (await client.get('http://test/.well-known/jwks.json')).json()
    key = next(k for k in published['keys'] if k['kid'] == kid)
    return dict(jwt.decode(signed, jwt.PyJWK(key), algorithms=['RS256'], options={'verify_aud': False}))


async def _space_token(client, app_headers: dict[str, str], app_id: str, name: str) -> tuple[str, dict[str, str]]:
    space = (await client.put(f'/apps/{app_id}/spaces/{name}', headers=app_headers)).json()
    token = (
        await client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': app_headers['Authorization'].removeprefix('Bearer '),
                'subject_token_type': ACCESS,
                'space': space['space_id'],
            },
        )
    ).json()['access_token']
    return str(space['space_id']), auth_header(token)


async def _profile(client, acme: CloudOrg) -> str:
    created = await client.post(f'/portal/orgs/{acme.org_id}/vm-profiles', json=BROWSER, headers=acme.admin)
    assert created.status_code == 201, created.text
    return str(created.json()['id'])


class Feed:
    def __init__(self, client, headers: dict[str, str]) -> None:
        self.client = client
        self.headers = headers
        self.cursor: str | None = None

    async def poll(self, kind: str | None = None) -> dict[str, dict]:
        """The rows (of *kind*, else every one) listed since the last poll, the latest per producer."""
        params = {'since': self.cursor} if self.cursor is not None else {}
        response = await self.client.get('/platform/producers', params=params, headers=self.headers)
        assert response.status_code == 200, response.text
        self.cursor = response.json()['cursor']
        rows = response.json()['producers']
        return {row['producer']['id']: row for row in rows if kind is None or row['producer']['kind'] == kind}


class TestAssigning:
    async def test_the_app_names_its_group_and_the_change_is_audited(self, client, acme):
        legal = await acme.group('Legal')
        app = await acme.app()

        response = await _assign(client, acme, app.client_id, legal)

        assert response.status_code == 200, response.text
        assert (response.json()['group_id'], response.json()['group_name']) == (legal, 'Legal')
        listed = (await client.get('/portal/apps', headers=acme.admin)).json()['apps']
        assert [(a['group_id'], a['group_name']) for a in listed] == [(legal, 'Legal')]
        rows = audit_rows(target_type='app', target_id=app.client_id)
        assert any(row['detail'] == {'group_id': legal} for row in rows)

    async def test_a_rename_leaves_the_group_alone(self, client, acme):
        legal = await acme.group('Legal')
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)

        renamed = await client.patch(f'/portal/apps/{app.client_id}', json={'name': 'Other'}, headers=acme.admin)

        assert renamed.json()['group_id'] == legal

    async def test_null_takes_it_out(self, client, acme):
        legal = await acme.group('Legal')
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)

        response = await _assign(client, acme, app.client_id, None)

        assert (response.json()['group_id'], response.json()['group_name']) == (None, None)

    async def test_a_fresh_start_keeps_the_group(self, client, acme):
        legal = await acme.group('Legal')
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)

        response = await client.post(
            f'/portal/apps/{app.client_id}/discard', json={'start_fresh': True}, headers=acme.admin
        )

        assert response.status_code == 200, response.text
        fresh = response.json()['fresh_app']
        assert fresh['app_id'] != app.client_id
        assert (fresh['group_id'], fresh['group_name']) == (legal, 'Legal')

    async def test_a_local_only_group_is_refused(self, client, acme):
        legal = await acme.group('Legal')
        await client.patch(f'/portal/groups/{legal}', json={'mode': 'local'}, headers=acme.admin)
        app = await acme.app()

        response = await _assign(client, acme, app.client_id, legal)

        assert response.status_code == 400
        assert (await client.get(f'/portal/apps/{app.client_id}', headers=acme.admin)).json()['group_id'] is None

    async def test_another_organisations_group_is_refused(self, client, acme):
        globex = await CloudOrg(client, slug='globex').create()
        theirs = await globex.group('Theirs')
        app = await acme.app()

        response = await _assign(client, acme, app.client_id, theirs)

        assert response.status_code == 400

    async def test_a_member_cannot(self, client, acme):
        legal = await acme.group('Legal')
        _, member = await acme.person('max@acme.com')
        app = await acme.app()

        response = await client.patch(f'/portal/apps/{app.client_id}', json={'group_id': legal}, headers=member)

        assert response.status_code == 403


class TestThePack:
    async def test_an_assigned_app_gets_the_groups_pack_signed_for_itself(self, client, acme):
        legal = await _legal(client, acme)
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)

        body = await _pack(client, await acme.app_token(app))

        claims = await _claims(client, body.pop('signed_pack'))
        assert (claims['sub'], claims['org']) == (app.client_id, acme.org_id)
        assert claims['policy'] == body
        assert body['group_id'] == legal
        names = {(e['kind'], e['entry_name']) for e in body['entries']}
        assert {('agents', 'reviewer'), ('hooks', 'pre-tool'), ('mcps', 'legal-mcp')} <= names

    async def test_an_app_in_no_group_gets_the_signed_no_pack(self, client, acme):
        app = await acme.app()

        body = await _pack(client, await acme.app_token(app))

        assert body['no_pack'] is True
        claims = await _claims(client, body['signed_pack'])
        assert (claims['sub'], claims['org'], claims['policy']) == (app.client_id, acme.org_id, None)

    async def test_it_revalidates(self, client, acme):
        legal = await _legal(client, acme)
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)
        headers = await acme.app_token(app)
        etag = (await client.get('/portal/me/group/pack', headers=headers)).headers['etag']

        again = await client.get('/portal/me/group/pack', headers={**headers, 'If-None-Match': etag})

        assert again.status_code == 304

    async def test_a_person_in_the_group_keeps_their_own_pack(self, client, acme):
        legal = await _legal(client, acme)
        ada, person = await acme.person('ada@acme.com', legal)
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)

        body = await _pack(client, person)

        claims = await _claims(client, body.pop('signed_pack'))
        assert (claims['sub'], body['group_id']) == (ada, legal)

    async def test_a_space_gets_its_apps_pack_signed_for_the_space(self, client, acme):
        legal = await _legal(client, acme)
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)
        space_id, space = await _space_token(client, await acme.app_token(app), app.client_id, 'cust-1')

        body = await _pack(client, space)

        claims = await _claims(client, body.pop('signed_pack'))
        assert (claims['sub'], claims['org'], body['group_id']) == (space_id, acme.org_id, legal)

    async def test_deleting_the_group_returns_the_app_to_its_own_settings(self, client, acme):
        await acme.approve_all()
        legal = await _legal(client, acme)
        app = await acme.app()
        await _assign(client, acme, app.client_id, legal)

        assert (await client.delete(f'/portal/groups/{legal}', headers=acme.admin)).status_code == 204

        assert (await client.get(f'/portal/apps/{app.client_id}', headers=acme.admin)).json()['group_id'] is None
        body = await _pack(client, await acme.app_token(app))
        assert body['no_pack'] is True


class TestTheVm:
    async def test_the_profile_follows_the_group(self, client, acme):
        browser = await _profile(client, acme)
        legal = await acme.group('Legal')
        await client.put(
            f'/portal/orgs/{acme.org_id}/groups/{legal}/vm-profile', json={'profile_id': browser}, headers=acme.admin
        )
        app = await acme.app()
        ref = ProducerRef(kind='app', id=app.client_id)
        own = (await VmProfiles().for_producer(acme.org_id, ref)).profile_id

        await _assign(client, acme, app.client_id, legal)
        assigned = (await VmProfiles().for_producer(acme.org_id, ref)).profile_id
        await _assign(client, acme, app.client_id, None)

        assert assigned == browser != own
        assert (await VmProfiles().for_producer(acme.org_id, ref)).profile_id == own

    async def test_the_feed_lists_the_groups_profile_and_follows_its_change(self, client, acme):
        feed = Feed(client, await platform(client))
        browser = await _profile(client, acme)
        legal = await acme.group('Legal')
        app = await acme.app()
        await client.post(f'/portal/apps/{app.client_id}/vm-credential', headers=acme.admin)
        await _assign(client, acme, app.client_id, legal)
        before = (await feed.poll('app'))[app.client_id]

        await client.put(
            f'/portal/orgs/{acme.org_id}/groups/{legal}/vm-profile', json={'profile_id': browser}, headers=acme.admin
        )
        after = (await feed.poll('app'))[app.client_id]

        assert before['profile']['profile_id'] != browser
        assert after['profile']['profile_id'] == browser
        assert after['active'] is True

    async def test_a_switch_to_local_makes_the_app_and_its_spaces_inactive(self, client, acme):
        feed = Feed(client, await platform(client))
        legal = await acme.group('Legal')
        app = await acme.app()
        await client.post(f'/portal/apps/{app.client_id}/vm-credential', headers=acme.admin)
        space_id, _ = await _space_token(client, await acme.app_token(app), app.client_id, 'cust-1')
        other = await acme.app('Other bot')
        await client.post(f'/portal/apps/{other.client_id}/vm-credential', headers=acme.admin)
        await _assign(client, acme, app.client_id, legal)
        await feed.poll()

        await client.patch(f'/portal/groups/{legal}', json={'mode': 'local'}, headers=acme.admin)
        rows = await feed.poll()

        assert (rows[app.client_id]['active'], rows[app.client_id]['inactive_reason']) == (False, 'group_local_only')
        assert other.client_id not in rows
        assert (rows[space_id]['active'], rows[space_id]['inactive_reason']) == (False, 'group_local_only')


class TestTheModel:
    async def test_the_groups_default_model_applies_to_the_apps_chat(self, client, acme, app):
        group = await client.post(
            '/portal/groups', json={'name': 'Legal', 'default_model': 'legal-reviewer'}, headers=acme.admin
        )
        assert group.status_code == 201, group.text
        registered = await acme.app()
        headers = await acme.app_token(registered)
        pool = AsyncMock()
        pool.acquire = AsyncMock(
            return_value=BackendLease(
                lease_id='l1', backend_id='gpu-01', api_key=None, base_url='http://gpu-01/v1', model='igni-1.0-27b'
            )
        )
        pool.models_on = AsyncMock(return_value={'igni-1.0-27b', 'legal-reviewer'})
        services = ChatServices(upstream=_Upstream())
        app.dependency_overrides[chat_services] = lambda: services

        async def chat() -> str | None:
            with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
                response = await client.post(
                    '/chat/completions', headers=headers, json={'messages': [{'role': 'user', 'content': 'hi'}]}
                )
            assert response.status_code == 200, response.text
            return pool.acquire.call_args.kwargs.get('model')

        try:
            unassigned = await chat()
            await _assign(client, acme, registered.client_id, group.json()['id'])
            assigned = await chat()
        finally:
            app.dependency_overrides.pop(chat_services, None)

        assert unassigned is None
        assert assigned == 'legal-reviewer'


class _Upstream:
    async def complete(self, *, lease, request) -> UpstreamCompletion:
        return UpstreamCompletion(usage=CompletionUsage(prompt_tokens=3, completion_tokens=4, total_tokens=7))
