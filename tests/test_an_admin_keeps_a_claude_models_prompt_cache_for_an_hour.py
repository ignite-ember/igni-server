"""An admin keeps a Claude model's prompt cache for an hour, and igni-core is told to ask for it.

Claude keeps a cached prompt five minutes unless the request's
`cache_control` says `ttl: "1h"`, which costs twice as much to write and
pays when replies come further apart. The server does not touch
`cache_control` — igni-core places it — so the setting is the model's own
on a Claude connection (`prompt_cache_ttl`), over a connection-wide default
of the same name, and `/chat/models` lists it
for the client to send: an hour only when every connection serving the
model to the organisation says so, since the router may pick any of them.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.backend import InferenceBackend
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.model_settings import ModelSettings
from tests.backend_pool_fakes import pool_over
from tests.conftest import auth_header, create_org, create_user, make_token
from tests.portal_backends import added, ANTHROPIC, AZURE

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing')]

CLAUDE = 'claude-opus-5-5'


def _claude(backend_id: str, ttl: str | None = None, *, connection: str | None = None) -> InferenceBackend:
    own = [ModelSettings(model=CLAUDE, prompt_cache_ttl=ttl)] if ttl else []
    return InferenceBackend(
        id=backend_id,
        kind='anthropic',
        api_key='sk-ant',
        models=[CLAUDE],
        model_settings=own,
        prompt_cache_ttl=connection,
    )


class TestTheConnectionSaysHowLong:
    def test_a_model_set_to_an_hour_keeps_it_for_an_hour(self):
        assert _claude('a', '1h').prompt_cache_ttl_for(CLAUDE) == '1h'

    def test_a_model_with_nothing_set_keeps_it_five_minutes(self):
        assert _claude('a').prompt_cache_ttl_for(CLAUDE) == '5m'

    def test_the_setting_alone_is_kept(self):
        assert _claude('a', '1h').model_settings == [ModelSettings(model=CLAUDE, prompt_cache_ttl='1h')]

    def test_the_connection_s_default_holds_where_the_model_sets_none(self):
        assert _claude('a', connection='1h').prompt_cache_ttl_for(CLAUDE) == '1h'

    def test_the_model_s_own_wins_over_the_connection_s(self):
        assert _claude('a', '5m', connection='1h').prompt_cache_ttl_for(CLAUDE) == '5m'
        assert _claude('a', '1h', connection='5m').prompt_cache_ttl_for(CLAUDE) == '1h'

    def test_an_openai_connection_is_refused_a_default_too(self):
        with pytest.raises(ValueError, match='for a Claude connection only'):
            InferenceBackend(id='gpt', base_url='http://gpt.internal/v1', models=['gpt-5'], prompt_cache_ttl='1h')

    def test_an_openai_connection_is_refused_it(self):
        with pytest.raises(ValueError, match='for a Claude connection only'):
            InferenceBackend(
                id='gpt',
                base_url='http://gpt.internal/v1',
                models=['gpt-5'],
                model_settings=[ModelSettings(model='gpt-5', prompt_cache_ttl='1h')],
            )

    def test_only_five_minutes_or_an_hour_are_taken(self):
        with pytest.raises(ValueError):
            ModelSettings(model=CLAUDE, prompt_cache_ttl='24h')  # type: ignore[arg-type]


class TestTheModelListSaysHowLong:
    @pytest.mark.parametrize(
        ('ttls', 'listed'),
        [(['1h'], '1h'), ([None], '5m'), (['1h', '1h'], '1h'), (['1h', None], '5m'), ([None, '1h'], '5m')],
    )
    async def test_an_hour_only_when_every_connection_serving_it_says_so(self, tmp_path, ttls, listed):
        backends = [_claude(f'c{n}', ttl) for n, ttl in enumerate(ttls)]
        pool, _redis = pool_over(backends, tmp_path)

        (served,) = await pool.served_models()

        assert served.prompt_cache_ttl == listed


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
def services(app, only_pinned_nodes):
    fresh = ChatServices()
    app.dependency_overrides[chat_services] = lambda: fresh
    yield fresh
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
async def admin(db, services) -> dict[str, str]:
    await create_user(db, user_id='admin-1', email='admin@test.com', is_super_admin=True)
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme')
    return auth_header(make_token('admin-1', org_id=str(org.id)))


class TestFromThePortal:
    async def test_set_on_a_claude_connection_it_is_stored_and_listed(self, client, admin, services):
        own = [{'model': CLAUDE, 'prompt_cache_ttl': '1h'}]
        node_id = await added(client, {**ANTHROPIC, 'model_settings': own}, admin)

        stored = (await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)).json()['model_settings']
        services.catalog.clear()
        listed = (await client.get('/chat/models', headers=admin)).json()['models']

        assert stored[0]['prompt_cache_ttl'] == '1h'
        assert {entry['id']: entry['prompt_cache_ttl'] for entry in listed} == {CLAUDE: '1h'}

    async def test_without_it_the_model_list_says_five_minutes(self, client, admin, services):
        await added(client, ANTHROPIC, admin)

        services.catalog.clear()
        listed = (await client.get('/chat/models', headers=admin)).json()['models']

        assert [entry['prompt_cache_ttl'] for entry in listed] == ['5m']

    async def test_on_an_openai_connection_it_is_refused(self, client, admin):
        own = [{'model': 'gpt-5', 'prompt_cache_ttl': '1h'}]

        resp = await client.post('/portal/inference/nodes', json={**AZURE, 'model_settings': own}, headers=admin)

        assert resp.status_code == 422, resp.text
        assert 'for a Claude connection only' in resp.text


class TestTheConnectionsDefaultFromThePortal:
    async def test_set_when_added_it_is_stored_and_listed(self, client, admin, services):
        node_id = await added(client, {**ANTHROPIC, 'prompt_cache_ttl': '1h'}, admin)

        stored = (await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)).json()
        services.catalog.clear()
        listed = (await client.get('/chat/models', headers=admin)).json()['models']

        assert stored['prompt_cache_ttl'] == '1h'
        assert [entry['prompt_cache_ttl'] for entry in listed] == ['1h']

    async def test_an_edit_sets_it_and_null_goes_back_to_five_minutes(self, client, admin, services):
        node_id = await added(client, ANTHROPIC, admin)

        set_ = await client.patch(f'/portal/inference/nodes/{node_id}', json={'prompt_cache_ttl': '1h'}, headers=admin)
        services.catalog.clear()
        after_set = (await client.get('/chat/models', headers=admin)).json()['models'][0]['prompt_cache_ttl']
        cleared = await client.patch(
            f'/portal/inference/nodes/{node_id}', json={'prompt_cache_ttl': None}, headers=admin
        )
        services.catalog.clear()
        after_clear = (await client.get('/chat/models', headers=admin)).json()['models'][0]['prompt_cache_ttl']

        assert (set_.status_code, cleared.status_code) == (200, 200)
        assert (after_set, after_clear) == ('1h', '5m')
        assert cleared.json()['prompt_cache_ttl'] is None

    async def test_an_edit_that_does_not_name_it_leaves_it(self, client, admin):
        node_id = await added(client, {**ANTHROPIC, 'prompt_cache_ttl': '1h'}, admin)

        resp = await client.patch(f'/portal/inference/nodes/{node_id}', json={'max_concurrent': 8}, headers=admin)

        assert resp.json()['prompt_cache_ttl'] == '1h'

    async def test_a_model_s_own_five_minutes_wins_in_the_model_list(self, client, admin, services):
        own = [{'model': CLAUDE, 'prompt_cache_ttl': '5m'}]
        await added(client, {**ANTHROPIC, 'prompt_cache_ttl': '1h', 'model_settings': own}, admin)

        services.catalog.clear()
        listed = (await client.get('/chat/models', headers=admin)).json()['models']

        assert [entry['prompt_cache_ttl'] for entry in listed] == ['5m']

    async def test_on_an_openai_connection_it_is_refused(self, client, admin):
        created = await client.post('/portal/inference/nodes', json={**AZURE, 'prompt_cache_ttl': '1h'}, headers=admin)
        node_id = await added(client, {**AZURE, 'node_id': 'azure-two'}, admin)
        edited = await client.patch(
            f'/portal/inference/nodes/{node_id}', json={'prompt_cache_ttl': '1h'}, headers=admin
        )

        assert (created.status_code, edited.status_code) == (422, 422)
