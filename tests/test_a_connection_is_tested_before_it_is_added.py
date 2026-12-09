"""The add page tests a connection before it exists, and any model on one that does, writing nothing.

`POST /portal/inference/nodes/draft/test` calls the provider with the
draft's address and credentials and lists its models where it can; `POST
/portal/inference/nodes/draft/models/test` sends one model a one-token
request; `POST /portal/inference/nodes/{node_id}/models/test` does the same
with a stored connection's credentials. A draft signs through a credentials
cache of its own, dropped with the request. An organisation admin's draft
is held to what adding it would be: no server identity, no address on the
server itself. A refusal from the provider is a 200 saying what it was.
"""

from __future__ import annotations

from collections.abc import Iterator
import json

from cryptography.fernet import Fernet
import httpx
import pytest

from app.api.base_v1.endpoints.portal.connection_tests import connection_tester
from app.api.base_v1.endpoints.portal.inference import node_probe
from app.config import settings
from app.db.sql.inference_nodes import InferenceNodeDB
from app.services.ai.health import NodeHealthProbe
from app.services.ai.pinned_nodes import PinnedNodes
from app.services.ai.provider_models.connection_tester import ConnectionTester
from app.services.ai.provider_models.model_listers import ModelListers
from app.services.ai.providers.credentials import CloudCredentials
from tests.cloud_fakes import FakeCloud, RoutedProvider, SERVICE_ACCOUNT
from tests.conftest import add_member, audit_rows, auth_header, create_org, create_user, make_token
from tests.portal_backends import added, routed
from tests.provider_listings import (
    anthropic_page,
    aws_error,
    foundation_page,
    FOUNDATION_PATH,
    HAIKU_3,
    OPUS,
    profiles_page,
    PROFILES_PATH,
    SONNET,
    SONNET_PROFILE,
)

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing', 'only_pinned_nodes', 'dns')]

DRAFT = '/portal/inference/nodes/draft/test'
DRAFT_MODEL = '/portal/inference/nodes/draft/models/test'

ANT_KEY = 'sk-ant-api03-ORGAKEYMATERIAL0001'
AWS_SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'

GPU_DRAFT = {'kind': 'openai', 'base_url': 'http://10.1.0.1:8000/v1', 'api_key': 'sk-node-0001', 'auth': 'api_key'}
ANTHROPIC_DRAFT = {'kind': 'anthropic', 'api_key': ANT_KEY, 'auth': 'api_key'}
BEDROCK_KEYS_DRAFT = {
    'kind': 'bedrock',
    'region': 'eu-central-1',
    'auth': 'access_keys',
    'auth_settings': {'access_key_id': 'AKIAIOSFODNN7EXAMPLE'},
    'credential': AWS_SECRET,
}
VERTEX_KEY_DRAFT = {
    'kind': 'vertex_anthropic',
    'project': 'acme-ai',
    'region': 'us-east5',
    'auth': 'service_account_key',
    'credential': SERVICE_ACCOUNT,
}
AZURE_KEY_DRAFT = {
    'kind': 'azure_openai',
    'base_url': 'https://acme.openai.azure.com/openai/v1',
    'auth': 'api_key',
    'api_key': 'azure-key-0001',
}

#: What host names resolve to while a draft is checked: nothing leaves the test.
NAMES = {'metadata.example': ['169.254.169.254']}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
def dns(monkeypatch):
    async def _resolve(host: str) -> list[str]:
        return NAMES.get(host, [])

    monkeypatch.setattr('app.services.ai.org_connection_rules.OrgConnectionRules._resolve_now', staticmethod(_resolve))


class World:
    """The providers every request reaches, the app's shared cloud, and each draft's own."""

    def __init__(self) -> None:
        self.provider = RoutedProvider({})
        self.shared = FakeCloud()
        self.drafts = FakeCloud()
        self.draft_caches: list[CloudCredentials] = []

    def answer(self, routes: dict[str, httpx.Response | list[httpx.Response]]) -> None:
        self.provider.routes = {path: a if isinstance(a, list) else [a] for path, a in routes.items()}

    def draft_credentials(self) -> CloudCredentials:
        cache = self.drafts.credentials()
        self.draft_caches.append(cache)
        return cache


@pytest.fixture
def world(app) -> Iterator[World]:
    made = World()
    shared = made.shared.credentials()
    app.dependency_overrides[connection_tester] = lambda: ConnectionTester(
        credentials=shared,
        nodes=PinnedNodes(),
        draft_credentials=made.draft_credentials,
        client_factory=made.provider,
    )
    app.dependency_overrides[node_probe] = lambda: NodeHealthProbe(
        credentials=shared, listers=ModelListers(credentials=shared, client_factory=made.provider)
    )
    yield made
    app.dependency_overrides.pop(connection_tester, None)
    app.dependency_overrides.pop(node_probe, None)


@pytest.fixture
async def people(db) -> dict[str, str]:
    """Org A's admin and member, org B's admin, and a super admin in an organisation of its own."""
    await create_user(db, user_id='super-1', email='super@test.com', is_super_admin=True)
    await create_user(db, user_id='admin-a', email='a@test.com')
    await create_user(db, user_id='admin-b', email='b@test.com')
    await create_user(db, user_id='dev-a', email='dev@test.com')
    home = await create_org(db, owner_user_id='super-1', slug='home', display_name='Home')
    org_a = await create_org(db, owner_user_id='admin-a', slug='org-a', display_name='Org A')
    org_b = await create_org(db, owner_user_id='admin-b', slug='org-b', display_name='Org B')
    await add_member(db, org_id=str(org_a.id), user_id='dev-a', role='member')
    return {
        'super': auth_header(make_token('super-1', org_id=str(home.id))),
        'a': auth_header(make_token('admin-a', org_id=str(org_a.id))),
        'member': auth_header(make_token('dev-a', org_id=str(org_a.id))),
        'b': auth_header(make_token('admin-b', org_id=str(org_b.id))),
        'a_id': str(org_a.id),
    }


class TestTheDraftTest:
    async def test_an_own_server_lists_its_models_and_limits(self, client, people, world):
        world.answer(
            {
                '/v1/models': httpx.Response(
                    200, json={'data': [{'id': 'qwen3-32b', 'max_model_len': 131072}, {'id': 'sql-lora'}]}
                )
            }
        )

        resp = await client.post(DRAFT, json=GPU_DRAFT, headers=people['a'])

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert isinstance(body.pop('latency_ms'), float)
        assert body == {
            'listing': 'listed',
            'credentials': 'accepted',
            'reachable': True,
            'models': [{'id': 'qwen3-32b', 'display_name': None}, {'id': 'sql-lora', 'display_name': None}],
            'detected': [{'model': 'qwen3-32b', 'max_output_tokens': None, 'context_length': 131072}],
            'detail': None,
        }
        assert world.provider.sent[0].headers['authorization'] == 'Bearer sk-node-0001'

    async def test_anthropics_api_lists_its_models_with_their_names_and_limits(self, client, people, world):
        world.answer({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS, SONNET))})

        resp = await client.post(DRAFT, json=ANTHROPIC_DRAFT, headers=people['a'])

        body = resp.json()
        assert body['models'] == [
            {'id': 'claude-opus-5-5', 'display_name': 'Claude Opus 5.5'},
            {'id': 'claude-sonnet-4-5-20250929', 'display_name': 'Claude Sonnet 4.5'},
        ]
        assert body['detected'] == [
            {'model': 'claude-opus-5-5', 'max_output_tokens': 128_000, 'context_length': 1_000_000},
            {'model': 'claude-sonnet-4-5-20250929', 'max_output_tokens': 64_000, 'context_length': 200_000},
        ]
        assert world.provider.sent[0].headers['x-api-key'] == ANT_KEY

    async def test_bedrock_lists_with_the_drafts_own_access_keys(self, client, people, world):
        world.answer({PROFILES_PATH: profiles_page(SONNET_PROFILE), FOUNDATION_PATH: foundation_page(HAIKU_3)})

        resp = await client.post(DRAFT, json=BEDROCK_KEYS_DRAFT, headers=people['a'])

        assert [model['id'] for model in resp.json()['models']] == [
            'eu.anthropic.claude-sonnet-4-5-20250929-v1:0',
            'anthropic.claude-3-haiku-20240307-v1:0',
        ]
        assert world.drafts.fetches[0][2:] == ({'access_key_id': 'AKIAIOSFODNN7EXAMPLE'}, AWS_SECRET)

    async def test_vertex_is_not_listable_but_its_key_is_tried(self, client, people, world):
        resp = await client.post(DRAFT, json=VERTEX_KEY_DRAFT, headers=people['a'])

        assert resp.json() == {
            'listing': 'not_listable',
            'credentials': 'obtained',
            'reachable': None,
            'models': [],
            'detected': [],
            'detail': 'Vertex AI does not list the models a project may call: add each model by its id and test it',
            'latency_ms': None,
        }
        assert world.provider.sent == []

    async def test_a_provider_that_does_not_answer_is_a_200_saying_so(self, client, people, world):
        world.provider.unreachable = True

        resp = await client.post(DRAFT, json=GPU_DRAFT, headers=people['a'])

        assert resp.status_code == 200
        assert (resp.json()['listing'], resp.json()['reachable']) == ('failed', False)

    async def test_refused_credentials_are_a_200_saying_so_and_never_echo_the_key(self, client, people, world):
        world.answer(
            {
                '/v1/models': httpx.Response(
                    401, json={'type': 'error', 'error': {'type': 'authentication_error', 'message': f'bad {ANT_KEY}'}}
                )
            }
        )

        resp = await client.post(DRAFT, json=ANTHROPIC_DRAFT, headers=people['a'])

        assert resp.status_code == 200
        assert (resp.json()['listing'], resp.json()['credentials']) == ('failed', 'refused')
        assert ANT_KEY not in resp.text

    async def test_nothing_is_stored(self, client, people, world):
        world.answer({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS))})

        await client.post(DRAFT, json=ANTHROPIC_DRAFT, headers=people['a'])

        assert await InferenceNodeDB().list_all(people['a_id']) == []

    async def test_each_draft_signs_with_a_cache_of_its_own_never_the_apps(self, client, people, world):
        for _ in range(2):
            await client.post(DRAFT, json=VERTEX_KEY_DRAFT, headers=people['a'])

        assert len(world.draft_caches) == 2
        assert len(world.drafts.fetches) == 2
        assert world.shared.fetches == []

    async def test_an_organisation_admins_draft_may_not_sign_as_the_server(self, client, people, world):
        resp = await client.post(
            DRAFT,
            json={**BEDROCK_KEYS_DRAFT, 'auth': 'ambient', 'auth_settings': {}, 'credential': None},
            headers=people['a'],
        )

        assert resp.status_code == 422
        assert resp.json()['detail'] == (
            "Connection 'new connection': the server's own cloud identity is the install's, not this organisation's. "
            'Use a key or credential of your own.'
        )
        assert (world.provider.sent, world.drafts.fetches) == ([], [])

    @pytest.mark.parametrize('base_url', ['http://localhost:8000/v1', 'http://metadata.example/v1'])
    async def test_an_organisation_admins_draft_may_not_point_at_the_server(self, client, people, world, base_url):
        resp = await client.post(DRAFT, json={**GPU_DRAFT, 'base_url': base_url}, headers=people['a'])

        assert resp.status_code == 422
        assert base_url in resp.json()['detail']
        assert world.provider.sent == []

    async def test_a_super_admins_draft_may_sign_as_the_server(self, client, people, world):
        world.answer({PROFILES_PATH: profiles_page(SONNET_PROFILE), FOUNDATION_PATH: foundation_page()})
        draft = {'kind': 'bedrock', 'region': 'eu-central-1', 'auth': 'ambient'}

        resp = await client.post(DRAFT, json=draft, headers=people['super'])

        assert resp.status_code == 200, resp.text
        assert resp.json()['listing'] == 'listed'

    async def test_a_draft_the_router_could_not_use_is_refused_naming_why_and_no_secret(self, client, people, world):
        resp = await client.post(DRAFT, json={**BEDROCK_KEYS_DRAFT, 'region': None}, headers=people['a'])

        assert resp.status_code == 422
        assert resp.json()['detail'] == "Backend 'new connection' (bedrock): a Bedrock backend needs its region"
        assert AWS_SECRET not in resp.text
        assert world.provider.sent == []

    async def test_a_member_may_not_test(self, client, people, world):
        resp = await client.post(DRAFT, json=GPU_DRAFT, headers=people['member'])

        assert resp.status_code == 403
        assert world.provider.sent == []

    async def test_the_test_is_in_the_audit_trail_without_its_secret(self, client, people, world):
        world.answer({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS))})

        await client.post(DRAFT, json=ANTHROPIC_DRAFT, headers=people['a'])

        rows = [row for row in audit_rows(actor_user_id='admin-a') if row['route'].endswith('/nodes/draft/test')]
        assert [(row['method'], row['status_code']) for row in rows] == [('POST', 200)]
        assert ANT_KEY not in repr(rows)


class TestTheDraftModelTest:
    async def test_a_bedrock_profile_answers_with_the_drafts_keys(self, client, people, world):
        world.answer(
            {
                '/model/eu.anthropic.claude-sonnet-4-5-20250929-v1:0/invoke': httpx.Response(
                    200, json={'type': 'message', 'content': [], 'usage': {'input_tokens': 8, 'output_tokens': 1}}
                )
            }
        )

        resp = await client.post(
            DRAFT_MODEL,
            json={**BEDROCK_KEYS_DRAFT, 'model': 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0'},
            headers=people['a'],
        )

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert isinstance(body.pop('latency_ms'), float)
        assert body == {
            'model': 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0',
            'outcome': 'ok',
            'status_code': 200,
            'message': None,
        }
        assert world.shared.fetches == []

    async def test_an_azure_deployment_that_does_not_exist_is_a_200_saying_not_found(self, client, people, world):
        world.answer(
            {
                '/openai/v1/chat/completions': httpx.Response(
                    404, json={'error': {'code': 'DeploymentNotFound', 'message': 'The API deployment does not exist.'}}
                )
            }
        )

        resp = await client.post(DRAFT_MODEL, json={**AZURE_KEY_DRAFT, 'model': 'gpt-5-prod'}, headers=people['a'])

        assert resp.status_code == 200
        assert (resp.json()['outcome'], resp.json()['message']) == ('not_found', 'The API deployment does not exist.')

    async def test_an_organisation_admins_draft_is_held_to_the_same_rules(self, client, people, world):
        draft = {'kind': 'vertex_anthropic', 'project': 'p', 'region': 'us-east5', 'model': 'claude-opus-4-1'}

        resp = await client.post(DRAFT_MODEL, json=draft, headers=people['a'])

        assert resp.status_code == 422
        assert "the server's own cloud identity is the install's" in resp.json()['detail']
        assert world.provider.sent == []

    async def test_a_model_must_be_named(self, client, people, world):
        resp = await client.post(DRAFT_MODEL, json={**AZURE_KEY_DRAFT, 'model': ''}, headers=people['a'])

        assert resp.status_code == 422
        assert 'azure-key-0001' not in resp.text


class TestAStoredConnectionsModelTest:
    async def _anthropic(self, client, headers) -> str:
        return await added(client, {**ANTHROPIC_DRAFT, 'node_id': 'claude', 'models': ['claude-opus-5-5']}, headers)

    async def test_it_is_tested_with_the_stored_key(self, client, people, world):
        world.answer({'/v1/messages': httpx.Response(200, json={'type': 'message', 'content': []})})
        node_id = await self._anthropic(client, people['a'])

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test', json={'model': 'claude-haiku-4-5'}, headers=people['a']
        )

        assert resp.status_code == 200, resp.text
        assert resp.json()['outcome'] == 'ok'
        (sent,) = world.provider.sent
        assert sent.headers['x-api-key'] == ANT_KEY
        assert sent.content and b'claude-haiku-4-5' in sent.content

    async def test_an_azure_model_is_sent_by_the_deployment_its_name_maps_to(self, client, people, world):
        world.answer({'/openai/v1/chat/completions': httpx.Response(200, json={'choices': []})})
        node_id = await added(
            client,
            {**AZURE_KEY_DRAFT, 'node_id': 'az', 'models': ['gpt-5'], 'model_ids': {'gpt-5': 'gpt-5-prod-eu'}},
            people['a'],
        )

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test', json={'model': 'gpt-5'}, headers=people['a']
        )

        assert (resp.json()['outcome'], resp.json()['model']) == ('ok', 'gpt-5-prod-eu')
        (sent,) = world.provider.sent
        assert json.loads(sent.content)['model'] == 'gpt-5-prod-eu'

    async def test_a_bedrock_model_is_invoked_by_the_profile_its_name_maps_to(self, client, people, world):
        profile = 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0'
        world.answer({f'/model/{profile}/invoke': httpx.Response(200, json={'type': 'message', 'content': []})})
        node_id = await added(
            client,
            {**BEDROCK_KEYS_DRAFT, 'node_id': 'br', 'models': ['sonnet'], 'model_ids': {'sonnet': profile}},
            people['a'],
        )

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test', json={'model': 'sonnet'}, headers=people['a']
        )

        assert (resp.json()['outcome'], resp.json()['model']) == ('ok', profile)
        assert [request.url.path for request in world.provider.sent] == [f'/model/{profile}/invoke']

    async def test_a_name_the_connection_does_not_serve_is_sent_as_the_providers_own_id(self, client, people, world):
        world.answer({'/openai/v1/chat/completions': httpx.Response(200, json={'choices': []})})
        node_id = await added(
            client,
            {**AZURE_KEY_DRAFT, 'node_id': 'az', 'models': ['gpt-5'], 'model_ids': {'gpt-5': 'gpt-5-prod-eu'}},
            people['a'],
        )

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test', json={'model': 'gpt-4.1-prod'}, headers=people['a']
        )

        assert (resp.json()['outcome'], resp.json()['model']) == ('ok', 'gpt-4.1-prod')
        assert json.loads(world.provider.sent[0].content)['model'] == 'gpt-4.1-prod'

    async def test_it_signs_with_the_apps_shared_credentials(self, client, people, world):
        world.answer(
            {
                '/v1/projects/acme-ai/locations/us-east5/publishers/anthropic/models/claude-opus-4-1:rawPredict': (
                    httpx.Response(200, json={'type': 'message', 'content': []})
                )
            }
        )
        node_id = await added(client, {**VERTEX_KEY_DRAFT, 'node_id': 'vc', 'models': ['claude-opus-4-1']}, people['a'])

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test', json={'model': 'claude-opus-4-1'}, headers=people['a']
        )

        assert resp.json()['outcome'] == 'ok'
        assert (len(world.shared.fetches), world.drafts.fetches) == (1, [])

    async def test_a_super_admin_tests_one_acting_in_its_organisation(self, client, people, world):
        world.answer({'/v1/messages': httpx.Response(200, json={'type': 'message', 'content': []})})
        node_id = await self._anthropic(client, people['a'])

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test?org_id={people["a_id"]}',
            json={'model': 'claude-opus-5-5'},
            headers=people['super'],
        )

        assert resp.json()['outcome'] == 'ok'

    async def test_another_organisations_is_not_found_and_not_called(self, client, people, world):
        node_id = await self._anthropic(client, people['a'])

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test', json={'model': 'claude-opus-5-5'}, headers=people['b']
        )

        assert resp.status_code == 404
        assert world.provider.sent == []

    async def test_a_member_may_not_test(self, client, people, world):
        node_id = await self._anthropic(client, people['a'])

        resp = await client.post(
            f'/portal/inference/nodes/{node_id}/models/test',
            json={'model': 'claude-opus-5-5'},
            headers=people['member'],
        )

        assert resp.status_code == 403
        assert world.provider.sent == []


class TestAListingCloudIsAskedAgain:
    async def test_bedrock_keeps_what_it_lists_now(self, client, people, world):
        world.answer({PROFILES_PATH: profiles_page(SONNET_PROFILE), FOUNDATION_PATH: foundation_page(HAIKU_3)})
        node_id = await added(
            client, {**BEDROCK_KEYS_DRAFT, 'node_id': 'bedrock', 'models': ['claude-3-haiku']}, people['a']
        )

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=people['a'])

        assert resp.status_code == 200, resp.text
        assert (resp.json()['reachable'], resp.json()['needs_credentials'], resp.json()['models']) == (
            True,
            False,
            ['eu.anthropic.claude-sonnet-4-5-20250929-v1:0', 'anthropic.claude-3-haiku-20240307-v1:0'],
        )
        stored = await client.get(f'/portal/inference/nodes/{node_id}', headers=people['a'])
        assert stored.json()['discovered_models'] == [
            'eu.anthropic.claude-sonnet-4-5-20250929-v1:0',
            'anthropic.claude-3-haiku-20240307-v1:0',
        ]

    async def test_anthropics_limits_reach_the_router_at_once(self, client, people, world):
        world.answer({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS))})
        node_id = await added(client, {**ANTHROPIC_DRAFT, 'node_id': 'c', 'models': ['claude-opus-5-5']}, people['a'])

        await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=people['a'])

        (backend,) = (await routed(people['a_id'])).values()
        assert backend.max_output_tokens_for('claude-opus-5-5') == 128_000

    async def test_refused_credentials_keep_what_was_found_before(self, client, people, world):
        refused = aws_error(403, 'UnrecognizedClientException', 'invalid token')
        world.answer({PROFILES_PATH: refused, FOUNDATION_PATH: refused})
        node_id = await added(
            client,
            {**BEDROCK_KEYS_DRAFT, 'node_id': 'b', 'models': ['m'], 'discovered_models': ['m', 'older']},
            people['a'],
        )

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=people['a'])

        assert resp.json()['needs_credentials'] is True
        stored = await client.get(f'/portal/inference/nodes/{node_id}', headers=people['a'])
        assert stored.json()['discovered_models'] == ['m', 'older']

    async def test_keys_that_may_not_list_keep_what_was_found_before(self, client, people, world):
        denied = aws_error(403, 'AccessDeniedException', 'not authorized')
        world.answer({PROFILES_PATH: denied, FOUNDATION_PATH: denied})
        node_id = await added(
            client,
            {**BEDROCK_KEYS_DRAFT, 'node_id': 'b', 'models': ['m'], 'discovered_models': ['m']},
            people['a'],
        )

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=people['a'])

        assert (resp.json()['reachable'], resp.json()['needs_credentials'], resp.json()['models']) == (True, False, [])
        stored = await client.get(f'/portal/inference/nodes/{node_id}', headers=people['a'])
        assert stored.json()['discovered_models'] == ['m']
