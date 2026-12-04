"""A group's default model may be one only an Anthropic-API connection serves.

igni in a VM reaches such a model on `/v1/messages`, naming it, so a group
default naming it is legitimate. The served check asks every wire; a model
nobody serves on any wire is still refused with the same 409.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.services.ai.backend import InferenceBackend
from app.services.ai.backend_pool import InferenceBackendPool
from app.services.ai.backend_provider import InferenceBackendProvider
from app.services.ai.providers.kinds import BackendKind
from tests.backend_pool_fakes import FakeRegistry
from tests.conftest import add_member, auth_header, create_org, create_user, make_token

ANTHROPIC_MODEL = 'claude-sonnet-4-5'
OPENAI_MODEL = 'igni-1.0-27b'


class _Rows:
    """The portal's connection table: one OpenAI node and one Anthropic-API connection."""

    def __init__(self, backends: list[InferenceBackend]) -> None:
        self._backends = backends

    async def list_all(self):
        return [SimpleNamespace(node_id=backend.id, enabled=True, backend=backend) for backend in self._backends]

    async def all_chosen(self):
        return []

    def to_backend(self, row, chosen_org_ids=()) -> InferenceBackend:
        return row.backend


class _NoDrains:
    async def drained_ids(self) -> set[str]:
        return set()


def _pool(org_id: str) -> InferenceBackendPool:
    backends = [
        InferenceBackend(id='gpu', base_url='http://gpu.internal:8000/v1', model=OPENAI_MODEL, max_concurrent=4),
        InferenceBackend(
            id='anthropic',
            base_url='https://api.anthropic.com',
            model=ANTHROPIC_MODEL,
            max_concurrent=4,
            owner_org_id=org_id,
            kind=BackendKind.ANTHROPIC,
            api_key='k',
        ),
    ]
    provider = InferenceBackendProvider(path='', inline='', registry=FakeRegistry(), pinned=_Rows(backends))
    return InferenceBackendPool(provider=provider, drains=_NoDrains())  # type: ignore[arg-type]


@pytest.fixture
async def admin(db):
    await create_user(db, user_id='admin-1', email='admin@test.com')
    org = await create_org(db, owner_user_id='admin-1', slug='abb', display_name='ABB')
    pool = _pool(str(org.id))
    with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
        yield auth_header(make_token('admin-1', org_id=str(org.id))), str(org.id)


async def _group(client, headers, **body) -> dict:
    resp = await client.post('/portal/groups', json={'name': 'QA', **body}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_an_anthropic_only_model_can_be_set_as_a_groups_default(client, admin):
    headers, _ = admin
    group = await _group(client, headers)

    resp = await client.patch(f'/portal/groups/{group["id"]}', json={'default_model': ANTHROPIC_MODEL}, headers=headers)

    assert resp.status_code == 200, resp.text
    assert resp.json()['default_model'] == ANTHROPIC_MODEL


async def test_a_group_can_be_created_with_an_anthropic_only_default(client, admin):
    headers, _ = admin

    group = await _group(client, headers, default_model=ANTHROPIC_MODEL)

    assert group['default_model'] == ANTHROPIC_MODEL


async def test_a_model_nobody_serves_is_still_refused_with_a_409(client, admin):
    headers, _ = admin
    group = await _group(client, headers)

    resp = await client.patch(f'/portal/groups/{group["id"]}', json={'default_model': 'claude-typo'}, headers=headers)

    assert resp.status_code == 409, resp.text
    detail = resp.json()['detail']
    assert "No inference node serves 'claude-typo'" in detail
    assert ANTHROPIC_MODEL in detail and OPENAI_MODEL in detail


async def test_nor_can_a_group_be_created_with_one(client, admin):
    headers, _ = admin

    resp = await client.post('/portal/groups', json={'name': 'QA', 'default_model': 'claude-typo'}, headers=headers)

    assert resp.status_code == 409, resp.text


async def test_the_pack_carries_the_anthropic_default_unchanged(client, admin, db):
    headers, org_id = admin
    await add_member(db, org_id=org_id, user_id='admin-1', role='admin')
    group = await _group(client, headers, default_model=ANTHROPIC_MODEL)
    await client.post(f'/portal/groups/{group["id"]}/members', json={'user_id': 'admin-1'}, headers=headers)

    pack = (await client.get('/portal/me/group/pack', headers=headers)).json()

    assert pack['default_model'] == ANTHROPIC_MODEL


async def test_an_agent_may_name_the_anthropic_only_model_too(client, admin):
    headers, _ = admin
    group = await _group(client, headers)

    resp = await client.post(
        f'/portal/groups/{group["id"]}/entries',
        json={
            'kind': 'agents',
            'entry_name': 'reviewer',
            'content': '---\nname: reviewer\ndescription: An agent\n---\n# Reviewer\n',
            'content_type': 'markdown',
            'model': ANTHROPIC_MODEL,
        },
        headers=headers,
    )

    assert resp.status_code in (200, 201), resp.text
