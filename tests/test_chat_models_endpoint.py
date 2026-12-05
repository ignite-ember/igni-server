"""Tests for GET /chat/models — model discovery endpoint for igni."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.services.ai.backend import InferenceBackend
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.schemas import ServedModel
from tests.backend_pool_fakes import pool_over
from tests.conftest import auth_header, create_org, create_user, make_token


async def _nothing() -> list:
    return []


def _cfg(key_id: str, model: str, base_url: str = 'http://gpu-01.internal:8000/v1') -> InferenceBackend:
    return InferenceBackend(
        id=key_id,
        api_key=None,
        base_url=base_url,
        model=model,
    )


@pytest.fixture(autouse=True)
def _fresh_catalog(app):
    """A fresh `ChatServices` per test, so the 60s model cache never carries over."""
    services = ChatServices()
    app.dependency_overrides[chat_services] = lambda: services
    yield
    app.dependency_overrides.pop(chat_services, None)


class TestListChatModels:
    async def test_unauthenticated_rejected(self, client):
        resp = await client.get('/chat/models')
        assert resp.status_code == 401

    async def test_returns_each_model_once_with_the_api_that_serves_it(self, client, db, tmp_path):
        await create_user(db, user_id='u1', email='u1@test.com')
        org = await create_org(db, owner_user_id='u1', slug='org-a', display_name='Org A')
        token = make_token('u1', org_id=str(org.id))

        pool, _redis = pool_over(
            [
                _cfg('opus-1', 'claude-opus-4-7'),
                _cfg('opus-2', 'claude-opus-4-7'),
                _cfg('haiku-1', 'claude-haiku-4-5'),
                InferenceBackend(id='anthropic', kind='anthropic', api_key='k', models=['claude-opus-5-5']),
            ],
            tmp_path,
        )

        with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
            resp = await client.get('/chat/models', headers=auth_header(token))

        assert resp.status_code == 200
        body = resp.json()
        # Each model once, in the order the pool first names it, with the API it is served on.
        assert body == {
            'models': [
                {
                    'id': 'claude-opus-4-7',
                    'api': 'openai',
                    'multimodal': False,
                    'max_output_tokens': None,
                    'max_output_tokens_source': None,
                    'context_length': None,
                    'prompt_cache_ttl': '5m',
                },
                {
                    'id': 'claude-haiku-4-5',
                    'api': 'openai',
                    'multimodal': False,
                    'max_output_tokens': None,
                    'max_output_tokens_source': None,
                    'context_length': None,
                    'prompt_cache_ttl': '5m',
                },
                {
                    'id': 'claude-opus-5-5',
                    'api': 'anthropic',
                    'multimodal': False,
                    'max_output_tokens': None,
                    'max_output_tokens_source': None,
                    'context_length': None,
                    'prompt_cache_ttl': '5m',
                },
            ]
        }
        # ``base_url`` is deliberately not returned — the CLI always
        # talks to the igni Server proxy, so upstream provider URLs
        # are routing internals the client doesn't need to see.
        for m in body['models']:
            assert 'base_url' not in m

    async def test_empty_pool_returns_empty_list(self, client, db, tmp_path):
        await create_user(db, user_id='u-empty', email='empty@test.com')
        org = await create_org(db, owner_user_id='u-empty', slug='empty-org', display_name='Empty')
        token = make_token('u-empty', org_id=str(org.id))

        empty = SimpleNamespace(served_models=lambda *, org_id: _nothing())

        with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: empty):
            resp = await client.get('/chat/models', headers=auth_header(token))

        assert resp.status_code == 200
        assert resp.json() == {'models': []}


class TestTheListIsTheCallersOrganisations:
    async def test_each_organisation_is_listed_what_it_may_use(self, client, db):
        """Its own connections' models and the shared ones' — another organisation's never."""
        await create_user(db, user_id='u-a', email='a@test.com')
        await create_user(db, user_id='u-b', email='b@test.com')
        org_a = await create_org(db, owner_user_id='u-a', slug='org-a', display_name='A')
        org_b = await create_org(db, owner_user_id='u-b', slug='org-b', display_name='B')
        served = {str(org_a.id): {'a-model': 'openai', 'shared': 'openai'}, str(org_b.id): {'shared': 'openai'}}
        asked: list[str | None] = []

        async def _served_models(*, org_id):
            asked.append(org_id)
            return [ServedModel(id=model, wire=wire, multimodal=False) for model, wire in served[org_id].items()]

        spy = SimpleNamespace(served_models=_served_models)
        with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: spy):
            a = await client.get('/chat/models', headers=auth_header(make_token('u-a', org_id=str(org_a.id))))
            b = await client.get('/chat/models', headers=auth_header(make_token('u-b', org_id=str(org_b.id))))

        assert [m['id'] for m in a.json()['models']] == ['a-model', 'shared']
        assert [m['id'] for m in b.json()['models']] == ['shared']
        assert asked == [str(org_a.id), str(org_b.id)]
