"""An admin sets each model's own settings on a connection, and they win over the connection's.

A connection serves several models, but its switches and limits were one
per connection: a model it should not offer could only be dropped, a
text-only model beside a vision one made the whole connection text-only,
and `gpt-5-chat-latest` took `gpt-5`'s 128,000. Now each model may have
its own `enabled`, `multimodal`, `max_output_tokens` and `max_concurrent`;
a null one is the connection's. Switched off, a model is neither routed to
nor listed there; a request carrying images goes where its model accepts
them; a model at its own limit sends the next request to another
connection, or to the queue. Names and values are audited.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.api.base_v1.schema.chat import ChatCompletionRequest
from app.api.base_v1.schema.messages import MessagesRequest
from app.config import settings
from app.services.ai.backend import BackendLease, InferenceBackend
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.model_settings import ModelSettings
from app.services.ai.pool_manager import PoolManager
from app.services.ai.schemas import ModelNotAvailableError, NoBackendAvailableError
from tests.backend_pool_fakes import pool_over
from tests.conftest import audit_rows, auth_header, create_org, create_user, make_token
from tests.portal_backends import added

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing')]

NODE = {
    'node_id': 'openai',
    'base_url': 'http://openai-gw.internal:8000/v1',
    'models': ['gpt-5-chat-latest', 'gpt-5', 'local-llm'],
}
#: Every setting null, as the API returns one.
NULLS = {'enabled': None, 'multimodal': None, 'max_output_tokens': None, 'max_concurrent': None}
CHAT_LATEST = {**NULLS, 'model': 'gpt-5-chat-latest', 'max_output_tokens': 16_384}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
def services(app, only_pinned_nodes):
    """A fresh `ChatServices` over the pool the connections just added are in."""
    fresh = ChatServices()
    app.dependency_overrides[chat_services] = lambda: fresh
    yield fresh
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
async def admin(db, services) -> dict[str, str]:
    await create_user(db, user_id='admin-1', email='admin@test.com', is_super_admin=True)
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme')
    return auth_header(make_token('admin-1', org_id=str(org.id)))


async def _stored(client, node_id: str, admin: dict[str, str]) -> list[dict]:
    resp = await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)
    assert resp.status_code == 200, resp.text
    return resp.json()['model_settings']


async def _edit(client, node_id: str, admin: dict[str, str], body: dict):
    return await client.patch(f'/portal/inference/nodes/{node_id}', json=body, headers=admin)


async def _listed(client, admin: dict[str, str], services: ChatServices) -> dict[str, dict]:
    services.catalog.clear()
    models = (await client.get('/chat/models', headers=admin)).json()['models']
    return {entry['id']: entry for entry in models}


def _backend(backend_id: str, *, models: list[str], own: tuple[ModelSettings, ...] = (), **fields) -> InferenceBackend:
    return InferenceBackend(
        id=backend_id,
        base_url=f'http://{backend_id}.internal:8000/v1',
        models=models,
        model_settings=list(own),
        **fields,
    )


class TestTheConnectionKeepsThem:
    async def test_added_with_some_it_keeps_them(self, client, admin):
        resp = await client.post(
            '/portal/inference/nodes', json={**NODE, 'model_settings': [CHAT_LATEST]}, headers=admin
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['model_settings'] == [CHAT_LATEST]
        assert await _stored(client, resp.json()['node_id'], admin) == [CHAT_LATEST]

    async def test_added_without_any_it_has_none(self, client, admin):
        node_id = await added(client, NODE, admin)

        assert await _stored(client, node_id, admin) == []

    async def test_a_row_that_sets_nothing_is_not_kept(self, client, admin):
        node_id = await added(client, {**NODE, 'model_settings': [{'model': 'gpt-5'}, CHAT_LATEST]}, admin)

        assert await _stored(client, node_id, admin) == [CHAT_LATEST]

    async def test_an_edit_replaces_them_and_an_empty_list_clears_them(self, client, admin):
        node_id = await added(client, {**NODE, 'model_settings': [CHAT_LATEST]}, admin)
        other = {**NULLS, 'model': 'local-llm', 'enabled': False, 'multimodal': True, 'max_concurrent': 4}

        assert (await _edit(client, node_id, admin, {'model_settings': [other]})).status_code == 200
        assert await _stored(client, node_id, admin) == [other]

        assert (await _edit(client, node_id, admin, {'model_settings': []})).status_code == 200
        assert await _stored(client, node_id, admin) == []

    async def test_an_edit_that_does_not_name_them_leaves_them(self, client, admin):
        node_id = await added(client, {**NODE, 'model_settings': [CHAT_LATEST]}, admin)

        await _edit(client, node_id, admin, {'max_output_tokens': 50_000})

        assert await _stored(client, node_id, admin) == [CHAT_LATEST]

    async def test_the_router_loads_them(self, client, admin):
        node_id = await added(client, {**NODE, 'model_settings': [CHAT_LATEST]}, admin)

        (backend,) = [b for b in await PoolManager().provider.load() if b.id == node_id]

        assert backend.model_settings == [ModelSettings(**CHAT_LATEST)]


class TestTheDeprecatedOutputLimitsAreStillTaken:
    async def test_added_with_them_they_become_settings(self, client, admin):
        limits = [{'model': 'gpt-5-chat-latest', 'max_output_tokens': 16_384}]

        resp = await client.post(
            '/portal/inference/nodes', json={**NODE, 'model_max_output_tokens': limits}, headers=admin
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['model_settings'] == [CHAT_LATEST]
        assert 'model_max_output_tokens' not in resp.json()

    async def test_an_edit_with_them_replaces_the_settings(self, client, admin):
        node_id = await added(client, {**NODE, 'model_settings': [{'model': 'gpt-5', 'enabled': False}]}, admin)

        resp = await _edit(
            client, node_id, admin, {'model_max_output_tokens': [{'model': 'local-llm', 'max_output_tokens': 4096}]}
        )

        assert resp.status_code == 200, resp.text
        assert await _stored(client, node_id, admin) == [{**NULLS, 'model': 'local-llm', 'max_output_tokens': 4096}]

    async def test_given_beside_the_settings_they_are_refused(self, client, admin):
        resp = await client.post(
            '/portal/inference/nodes',
            json={**NODE, 'model_settings': [CHAT_LATEST], 'model_max_output_tokens': []},
            headers=admin,
        )

        assert resp.status_code == 422, resp.text
        assert 'give model_settings only' in resp.text


class TestWhatIsRefused:
    @pytest.mark.parametrize(
        'setting',
        [
            {'max_output_tokens': 0},
            {'max_output_tokens': -1},
            {'max_output_tokens': 1_000_001},
            {'max_concurrent': 0},
            {'max_concurrent': 10_001},
        ],
    )
    async def test_a_number_out_of_bounds(self, client, admin, setting):
        own = [{'model': 'gpt-5', **setting}]
        roomy = {**NODE, 'max_concurrent': 20_000}

        created = await client.post('/portal/inference/nodes', json={**roomy, 'model_settings': own}, headers=admin)
        node_id = await added(client, {**roomy, 'node_id': 'other'}, admin)
        edited = await _edit(client, node_id, admin, {'model_settings': own})

        assert (created.status_code, edited.status_code) == (422, 422)

    async def test_the_bounds_themselves_are_taken(self, client, admin):
        top = {**NULLS, 'model': 'gpt-5', 'max_output_tokens': 1_000_000, 'max_concurrent': 10_000}
        bottom = {**NULLS, 'model': 'local-llm', 'max_output_tokens': 1, 'max_concurrent': 1}

        resp = await client.post(
            '/portal/inference/nodes',
            json={**NODE, 'max_concurrent': 10_000, 'model_settings': [top, bottom]},
            headers=admin,
        )

        assert resp.status_code == 201, resp.text

    async def test_more_requests_at_a_time_than_the_connection_takes(self, client, admin):
        resp = await client.post(
            '/portal/inference/nodes',
            json={**NODE, 'max_concurrent': 8, 'model_settings': [{'model': 'gpt-5', 'max_concurrent': 9}]},
            headers=admin,
        )

        assert resp.status_code == 422, resp.text
        assert "a model's requests at a time exceed the connection's 8: gpt-5" in resp.text

    async def test_lowering_the_connection_below_a_models_limit(self, client, admin):
        node_id = await added(
            client, {**NODE, 'max_concurrent': 8, 'model_settings': [{'model': 'gpt-5', 'max_concurrent': 8}]}, admin
        )

        assert (await _edit(client, node_id, admin, {'max_concurrent': 7})).status_code == 422
        assert (await _edit(client, node_id, admin, {'max_concurrent': 8})).status_code == 200

    async def test_a_model_the_connection_does_not_serve(self, client, admin):
        resp = await client.post(
            '/portal/inference/nodes',
            json={**NODE, 'model_settings': [{'model': 'gpt-4o', 'enabled': False}]},
            headers=admin,
        )

        assert resp.status_code == 422, resp.text
        assert 'settings are given for models it does not serve: gpt-4o' in resp.text

    async def test_a_model_named_twice(self, client, admin):
        twice = [CHAT_LATEST, {'model': 'gpt-5-chat-latest', 'enabled': False}]

        resp = await client.post('/portal/inference/nodes', json={**NODE, 'model_settings': twice}, headers=admin)

        assert resp.status_code == 422, resp.text
        assert 'a model has more than one set of settings: gpt-5-chat-latest' in resp.text

    async def test_dropping_a_model_that_still_has_some(self, client, admin):
        node_id = await added(client, {**NODE, 'model_settings': [CHAT_LATEST]}, admin)

        resp = await _edit(client, node_id, admin, {'models': ['gpt-5']})

        assert resp.status_code == 422, resp.text


class TestEachValueIsTheModelsOwnElseTheConnections:
    def test_the_output_limit_the_images_and_the_concurrency(self):
        backend = _backend(
            'b',
            models=['own', 'inherits'],
            max_output_tokens=64_000,
            multimodal=True,
            max_concurrent=10,
            own=(ModelSettings(model='own', max_output_tokens=16_384, multimodal=False, max_concurrent=3),),
        )

        assert [backend.max_output_tokens_for(m) for m in backend.models] == [16_384, 64_000]
        assert [backend.accepts_images_for(m) for m in backend.models] == [False, True]
        assert [backend.model_concurrency_limit(m) for m in backend.models] == [3, None]

    def test_a_model_may_accept_images_on_a_text_only_connection(self):
        backend = _backend('b', models=['vision'], own=(ModelSettings(model='vision', multimodal=True),))

        assert backend.accepts_images_for('vision') is True

    def test_a_lease_holds_a_request_to_its_models_own_maximum(self):
        backend = _backend(
            'b',
            models=['gpt-5-chat-latest', 'gpt-5'],
            max_output_tokens=64_000,
            own=(ModelSettings(**CHAT_LATEST),),
        )

        leases = [BackendLease.for_backend(backend, lease_id='l', model=model) for model in backend.models]

        assert [lease.max_output_tokens for lease in leases] == [16_384, 64_000]

    async def test_the_model_list_takes_the_models_own_then_the_connections_then_the_familys(
        self, client, admin, services
    ):
        node_id = await added(client, {**NODE, 'model_settings': [CHAT_LATEST]}, admin)

        listed = await _listed(client, admin, services)
        assert {name: entry['max_output_tokens'] for name, entry in listed.items()} == {
            'gpt-5-chat-latest': 16_384,
            'gpt-5': 128_000,
            'local-llm': None,
        }

        await _edit(client, node_id, admin, {'max_output_tokens': 64_000})
        listed = await _listed(client, admin, services)
        assert {name: entry['max_output_tokens'] for name, entry in listed.items()} == {
            'gpt-5-chat-latest': 16_384,
            'gpt-5': 64_000,
            'local-llm': 64_000,
        }

        await _edit(client, node_id, admin, {'model_settings': []})
        assert (await _listed(client, admin, services))['gpt-5-chat-latest']['max_output_tokens'] == 64_000

    async def test_the_smallest_any_connection_serving_it_sets_is_listed(self, client, admin, services):
        await added(client, {**NODE, 'model_settings': [CHAT_LATEST]}, admin)
        await added(
            client,
            {**NODE, 'node_id': 'second', 'model_settings': [{**CHAT_LATEST, 'max_output_tokens': 8192}]},
            admin,
        )

        assert (await _listed(client, admin, services))['gpt-5-chat-latest']['max_output_tokens'] == 8192

    async def test_the_model_list_says_per_model_which_take_images(self, client, admin, services):
        await added(
            client,
            {**NODE, 'multimodal': True, 'model_settings': [{'model': 'local-llm', 'multimodal': False}]},
            admin,
        )

        listed = await _listed(client, admin, services)

        assert {name: entry['multimodal'] for name, entry in listed.items()} == {
            'gpt-5-chat-latest': True,
            'gpt-5': True,
            'local-llm': False,
        }


class TestASwitchedOffModel:
    async def test_is_not_listed_when_nothing_else_serves_it(self, client, admin, services):
        await added(client, {**NODE, 'model_settings': [{'model': 'gpt-5', 'enabled': False}]}, admin)

        assert set(await _listed(client, admin, services)) == {'gpt-5-chat-latest', 'local-llm'}

    async def test_is_listed_while_another_connection_serves_it(self, client, admin, services):
        await added(client, {**NODE, 'model_settings': [{'model': 'gpt-5', 'enabled': False}]}, admin)
        await added(client, {**NODE, 'node_id': 'second', 'models': ['gpt-5']}, admin)

        assert 'gpt-5' in await _listed(client, admin, services)

    async def test_a_group_may_not_pin_it_when_nothing_else_serves_it(self, client, admin):
        await added(client, {**NODE, 'model_settings': [{'model': 'gpt-5', 'enabled': False}]}, admin)

        refused = await client.post('/portal/groups', json={'name': 'Legal', 'default_model': 'gpt-5'}, headers=admin)
        taken = await client.post('/portal/groups', json={'name': 'Eng', 'default_model': 'local-llm'}, headers=admin)

        assert refused.status_code == 409, refused.text
        assert "No inference node serves 'gpt-5'" in refused.json()['detail']
        assert taken.status_code == 201, taken.text

    async def test_is_refused_by_the_router_when_nothing_else_serves_it(self, tmp_path):
        off = _backend('a', models=['m', 'n'], own=(ModelSettings(model='m', enabled=False),))
        pool, _ = pool_over([off], tmp_path)

        with pytest.raises(ModelNotAvailableError) as refused:
            await pool.acquire('u', model='m')

        assert refused.value.available == ['n']

    async def test_is_routed_to_the_connection_that_still_serves_it(self, tmp_path):
        off = _backend('a', models=['m'], own=(ModelSettings(model='m', enabled=False),))
        on = _backend('b', models=['m'])
        pool, _ = pool_over([off, on], tmp_path)

        leases = [await pool.acquire(f'u{i}', model='m') for i in range(4)]

        assert {lease.backend_id for lease in leases} == {'b'}

    async def test_a_request_naming_no_model_gets_the_first_one_switched_on(self, tmp_path):
        backend = _backend('a', models=['base', 'adapter'], own=(ModelSettings(model='base', enabled=False),))
        pool, _ = pool_over([backend], tmp_path)

        lease = await pool.acquire('u')

        assert lease.model == 'adapter'

    async def test_a_connection_with_every_model_switched_off_takes_nothing(self, tmp_path):
        dark = _backend('a', models=['m'], own=(ModelSettings(model='m', enabled=False),))
        lit = _backend('b', models=['n'])
        pool, _ = pool_over([dark, lit], tmp_path)

        leases = [await pool.acquire(f'u{i}') for i in range(4)]

        assert {lease.backend_id for lease in leases} == {'b'}


class TestARequestCarryingImages:
    async def test_goes_only_where_its_model_accepts_them(self, tmp_path):
        text_only = _backend('text', models=['m'])
        seeing = _backend('seeing', models=['m'], own=(ModelSettings(model='m', multimodal=True),))
        pool, _ = pool_over([text_only, seeing], tmp_path)

        leases = [await pool.acquire(f'u{i}', model='m', images=True) for i in range(4)]

        assert {lease.backend_id for lease in leases} == {'seeing'}

    async def test_a_model_switched_to_text_only_is_skipped_on_a_multimodal_connection(self, tmp_path):
        blind = _backend('blind', models=['m'], multimodal=True, own=(ModelSettings(model='m', multimodal=False),))
        seeing = _backend('seeing', models=['m'], multimodal=True)
        pool, _ = pool_over([blind, seeing], tmp_path)

        leases = [await pool.acquire(f'u{i}', model='m', images=True) for i in range(4)]

        assert {lease.backend_id for lease in leases} == {'seeing'}

    async def test_a_request_without_images_goes_to_either(self, tmp_path):
        text_only = _backend('text', models=['m'])
        seeing = _backend('seeing', models=['m'], multimodal=True)
        pool, _ = pool_over([text_only, seeing], tmp_path)

        leases = [await pool.acquire(f'u{i}', model='m') for i in range(4)]

        assert {lease.backend_id for lease in leases} == {'text', 'seeing'}

    async def test_with_none_accepting_them_it_is_routed_as_before(self, tmp_path):
        pool, _ = pool_over([_backend('text', models=['m'])], tmp_path)

        lease = await pool.acquire('u', model='m', images=True)

        assert lease.backend_id == 'text'

    async def test_a_full_seeing_connection_makes_it_wait_rather_than_go_blind(self, tmp_path):
        text_only = _backend('text', models=['m'])
        seeing = _backend('seeing', models=['m'], multimodal=True, max_concurrent=1)
        pool, _ = pool_over([text_only, seeing], tmp_path)
        await pool.acquire('u1', model='m', images=True)

        with pytest.raises(NoBackendAvailableError):
            await pool.acquire('u2', model='m', images=True)

    def test_a_chat_request_says_whether_it_carries_one(self):
        image = {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,AAAA'}}
        plain = ChatCompletionRequest(messages=[{'role': 'user', 'content': 'hi'}])
        parts = ChatCompletionRequest(messages=[{'role': 'user', 'content': [{'type': 'text', 'text': 'x'}, image]}])
        tool = ChatCompletionRequest(messages=[{'role': 'tool', 'tool_call_id': 't', 'content': [image]}])

        assert [plain.carries_images, parts.carries_images, tool.carries_images] == [False, True, True]

    def test_a_messages_request_says_whether_it_carries_one_even_in_a_tool_result(self):
        image = {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': 'AAAA'}}
        nested = {'type': 'tool_result', 'tool_use_id': 't', 'content': [{'type': 'text', 'text': 'x'}, image]}

        def asked(content) -> MessagesRequest:
            return MessagesRequest(model='m', max_tokens=10, messages=[{'role': 'user', 'content': content}])

        assert [asked('hi').carries_images, asked([image]).carries_images, asked([nested]).carries_images] == [
            False,
            True,
            True,
        ]


class TestAModelAtItsOwnLimit:
    async def test_sends_the_next_request_to_another_connection(self, tmp_path):
        capped = _backend('capped', models=['m'], own=(ModelSettings(model='m', max_concurrent=1),))
        other = _backend('other', models=['m'], max_concurrent=1)
        pool, _ = pool_over([capped, other], tmp_path)

        first = await pool.acquire('u1', model='m')
        second = await pool.acquire('u2', model='m')

        assert {first.backend_id, second.backend_id} == {'capped', 'other'}

    async def test_with_nowhere_else_the_request_waits_until_it_is_released(self, tmp_path):
        capped = _backend('capped', models=['m', 'n'], own=(ModelSettings(model='m', max_concurrent=1),))
        pool, _ = pool_over([capped], tmp_path)
        held = await pool.acquire('u1', model='m')

        with pytest.raises(NoBackendAvailableError):
            await pool.acquire('u2', model='m')
        other_model = await pool.acquire('u3', model='n')
        await pool.release(held)
        again = await pool.acquire('u2', model='m')

        assert (other_model.backend_id, again.backend_id) == ('capped', 'capped')

    async def test_a_pinned_user_moves_on_while_the_model_is_full(self, tmp_path):
        capped = _backend('capped', models=['m'], own=(ModelSettings(model='m', max_concurrent=1),))
        other = _backend('other', models=['m'], max_concurrent=100)
        pool, redis = pool_over([capped, other], tmp_path)
        await redis.set(pool._sticky_key(user_id='ada', model='m'), 'capped')

        first = await pool.acquire('ada', model='m')
        second = await pool.acquire('ada', model='m')

        assert (first.backend_id, second.backend_id) == ('capped', 'other')

    async def test_a_model_with_no_limit_of_its_own_fills_the_whole_connection(self, tmp_path):
        backend = _backend('b', models=['m', 'n'], max_concurrent=3, own=(ModelSettings(model='n', max_concurrent=1),))
        pool, _ = pool_over([backend], tmp_path)

        leases = [await pool.acquire(f'u{i}', model='m') for i in range(3)]

        assert len(leases) == 3
        with pytest.raises(NoBackendAvailableError):
            await pool.acquire('u9', model='m')

    async def test_the_lighter_loaded_connection_wins_by_the_models_own_ratio(self, tmp_path):
        capped = _backend('capped', models=['m'], max_concurrent=100, own=(ModelSettings(model='m', max_concurrent=2),))
        roomy = _backend('roomy', models=['m'], max_concurrent=4)
        pool, _ = pool_over([capped, roomy], tmp_path)

        # One each: capped's model is then half full (1/2), roomy a quarter (1/4), so roomy takes the third.
        first = await pool.acquire('u1', model='m')
        second = await pool.acquire('u2', model='m')
        third = await pool.acquire('u3', model='m')

        assert {first.backend_id, second.backend_id} == {'capped', 'roomy'}
        assert third.backend_id == 'roomy'

    async def test_a_lease_given_back_frees_the_models_count_too(self, tmp_path):
        capped = _backend('capped', models=['m'], own=(ModelSettings(model='m', max_concurrent=1),))
        pool, redis = pool_over([capped], tmp_path)

        held = await pool.acquire('u1', model='m')
        await pool.release(held)

        assert await redis.zcard(pool._model_inflight_key('capped', 'm')) == 0


async def test_setting_them_is_audited_with_names_and_values(client, admin):
    switched = {**NULLS, 'model': 'gpt-5', 'enabled': False, 'max_concurrent': 2}
    node_id = await added(client, {**NODE, 'model_settings': [CHAT_LATEST, switched]}, admin)
    await _edit(client, node_id, admin, {'model_settings': []})
    await _edit(client, node_id, admin, {'max_concurrent': 8})

    rows = [r for r in reversed(audit_rows(actor_user_id='admin-1')) if '/inference/nodes' in r['route']]

    assert [(r['method'], (r['detail'] or {}).get('model_settings')) for r in rows] == [
        ('POST', [CHAT_LATEST, switched]),
        ('PATCH', []),
        ('PATCH', None),
    ]
