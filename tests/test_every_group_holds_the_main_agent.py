"""Every group holds the main agent, igni itself, as one of its agents.

One entry per group, seeded from the shipped `default_group_agents/igni.md`:
an admin edits its prompt, model and the agents it may call, and resets
it to what igni ships, but cannot delete it. The signed pack carries it as
an agent entry marked `is_main`, with the agents it may call as `agents`.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
import uuid

from pydantic import ValidationError
import pytest
from sqlalchemy.exc import IntegrityError

from app.db.sql.group_entries import GroupEntriesDB
from app.services.portal.default_group import DefaultGroup
from app.services.portal.main_agent_seed import MAIN_AGENT_FILE, MAIN_AGENT_NAME, MainAgentSeed
from tests.conftest import add_member, auth_header, create_org, create_user, make_token

pytestmark = pytest.mark.anyio

SHIPPED = MAIN_AGENT_FILE.read_text(encoding='utf-8')
_ROOT = Path(__file__).resolve().parents[1]
_CORE_PROMPT = _ROOT.parent / 'igni-core' / 'src' / 'igni_core' / 'core' / 'prompts' / 'main_agent.md'


@pytest.fixture(autouse=True)
def served_models(monkeypatch):
    """A pool serving one model the main agent can be pinned to."""

    async def _list(self, *, org_id):
        return [('igni-1.0-27b', 'http://gpu-01:8000/v1')]

    monkeypatch.setattr('app.services.ai.backend_pool.InferenceBackendPool.list_available_models', _list)


@pytest.fixture
async def legal(client, db):
    """An admin in a new group called Legal, holding one specialist."""
    suffix = uuid.uuid4().hex[:8]
    admin_id = f'admin-{suffix}'
    await create_user(db, user_id=admin_id, email=f'{admin_id}@example.invalid')
    org = await create_org(db, owner_user_id=admin_id, slug=f'main-{suffix}', display_name='Main')
    org_id = str(org.id)
    await add_member(db, org_id=org_id, user_id=admin_id, role='admin')
    headers = {**auth_header(make_token(admin_id, org_id=org_id)), 'X-Org-Id': org_id}
    group = (await client.post('/portal/groups', json={'name': 'Legal'}, headers=headers)).json()
    await client.post(f'/portal/groups/{group["id"]}/members', json={'user_id': admin_id}, headers=headers)
    created = await client.post(
        f'/portal/groups/{group["id"]}/entries',
        json={
            'kind': 'agents',
            'entry_name': 'reviewer',
            'content': '---\nname: reviewer\ndescription: Reviews\n---\nReviews.',
            'content_type': 'markdown',
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    return {'headers': headers, 'org_id': org_id, 'group_id': group['id'], 'user_id': admin_id}


async def _entries(client, legal) -> list[dict]:
    resp = await client.get(f'/portal/groups/{legal["group_id"]}/entries', headers=legal['headers'])
    assert resp.status_code == 200, resp.text
    return resp.json()['entries']


async def _main(client, legal) -> dict:
    mains = [entry for entry in await _entries(client, legal) if entry['is_main']]
    assert len(mains) == 1
    return mains[0]


async def _pack(client, legal, etag: str | None = None):
    headers = auth_header(make_token(legal['user_id'], org_id=legal['org_id']))
    if etag:
        headers['If-None-Match'] = etag
    return await client.get('/portal/me/group/pack', headers=headers)


def _policy(signed: str) -> dict:
    raw = signed.split('.')[1]
    return json.loads(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4)))['policy']


class TestTheShippedFile:
    def test_it_is_igni_under_a_frontmatter_of_its_own(self):
        assert SHIPPED.startswith('---\nname: igni\ndescription: ')
        assert '<!-- section:identity -->' in SHIPPED
        assert '{{AGENT_CATALOG}}' in SHIPPED

    @pytest.mark.skipif(not _CORE_PROMPT.is_file(), reason='no igni-core checkout beside this one')
    def test_its_body_is_cores_main_agent_byte_for_byte(self):
        _, _, body = SHIPPED.partition('\n---\n')
        assert body == _CORE_PROMPT.read_text(encoding='utf-8')

    def test_t0040_froze_what_ships_today(self):
        """Existing groups got t0040's copy; a refresh of igni.md needs a migration of its own."""
        source = (_ROOT / 'alembic_tenant' / 'versions' / 't0040_every_group_holds_the_main_agent.py').read_text()
        namespace: dict = {}
        frozen = source.split('#: `default_group_agents/igni.md` at this revision.')[1]
        exec(compile(frozen, 't0040', 'exec'), namespace)
        assert namespace['_MAIN_AGENT'] == SHIPPED


class TestEveryGroupHoldsOne:
    async def test_a_new_group_holds_exactly_one_seeded_from_the_default(self, client, legal):
        main = await _main(client, legal)

        assert (main['kind'], main['entry_name'], main['content'], main['enabled']) == (
            'agents',
            MAIN_AGENT_NAME,
            SHIPPED,
            True,
        )
        assert (main['model'], main['agents']) == (None, None)

    async def test_the_default_group_holds_exactly_one(self, client, legal):
        group = await DefaultGroup().ensure_for_org(legal['org_id'], created_by_user_id=legal['user_id'])

        rows = await GroupEntriesDB().list_entries(legal['org_id'], str(group.id))

        assert [(row.entry_name, row.content) for row in rows if row.is_main] == [(MAIN_AGENT_NAME, SHIPPED)]

    async def test_a_copy_holds_the_copy_of_it(self, client, legal):
        main = await _main(client, legal)
        await client.patch(
            f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}',
            json={'agents': ['reviewer']},
            headers=legal['headers'],
        )

        copy = await client.post(
            f'/portal/groups/{legal["group_id"]}/copy', json={'name': 'Platform'}, headers=legal['headers']
        )

        copied = await _main(client, {**legal, 'group_id': copy.json()['id']})
        assert (copied['entry_name'], copied['agents']) == (MAIN_AGENT_NAME, ['reviewer'])

    async def test_a_second_one_is_refused_by_the_database(self, legal):
        with pytest.raises(IntegrityError):
            await GroupEntriesDB().create_entry(
                legal['org_id'],
                group_id=legal['group_id'],
                entry=MainAgentSeed().entry_create().model_copy(update={'entry_name': 'igni-2'}),
                by_user_id=None,
            )

    async def test_another_agent_cannot_take_its_name(self, client, legal):
        resp = await client.post(
            f'/portal/groups/{legal["group_id"]}/entries',
            json={
                'kind': 'agents',
                'entry_name': 'igni',
                'content': '---\nname: igni\ndescription: Mine\n---\n',
                'content_type': 'markdown',
            },
            headers=legal['headers'],
        )

        assert resp.status_code == 409


class TestEditingIt:
    async def test_its_prompt_model_and_agents_change(self, client, legal):
        main = await _main(client, legal)

        resp = await client.patch(
            f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}',
            json={'content': '---\nname: igni\n---\nBe brief.', 'model': 'igni-1.0-27b', 'agents': ['reviewer']},
            headers=legal['headers'],
        )

        assert resp.status_code == 200, resp.text
        edited = await _main(client, legal)
        assert (edited['content'], edited['model'], edited['agents']) == (
            '---\nname: igni\n---\nBe brief.',
            'igni-1.0-27b',
            ['reviewer'],
        )

    async def test_an_explicit_null_gives_it_every_agent_again(self, client, legal):
        main = await _main(client, legal)
        path = f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}'
        await client.patch(path, json={'agents': ['reviewer']}, headers=legal['headers'])

        await client.patch(path, json={'enabled': True}, headers=legal['headers'])
        assert (await _main(client, legal))['agents'] == ['reviewer']
        await client.patch(path, json={'agents': None}, headers=legal['headers'])
        assert (await _main(client, legal))['agents'] is None

    async def test_another_entry_cannot_name_agents_to_call(self, client, legal):
        reviewer = next(e for e in await _entries(client, legal) if e['entry_name'] == 'reviewer')

        resp = await client.patch(
            f'/portal/groups/{legal["group_id"]}/entries/{reviewer["id"]}',
            json={'agents': ['reviewer']},
            headers=legal['headers'],
        )

        assert resp.status_code == 422
        assert 'Only the main agent' in resp.json()['detail']

    def test_an_agent_name_is_never_empty(self):
        from app.api.base_v1.schema.portal.group_entries import UpdateEntryRequest

        with pytest.raises(ValidationError):
            UpdateEntryRequest(agents=[''])


class TestItCannotBeDeleted:
    async def test_a_delete_is_refused_and_it_stays(self, client, legal):
        main = await _main(client, legal)

        resp = await client.delete(f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}', headers=legal['headers'])

        assert resp.status_code == 409
        assert 'cannot be deleted' in resp.json()['detail']
        assert (await _main(client, legal))['id'] == main['id']

    async def test_another_agent_still_can_be(self, client, legal):
        reviewer = next(e for e in await _entries(client, legal) if e['entry_name'] == 'reviewer')

        resp = await client.delete(
            f'/portal/groups/{legal["group_id"]}/entries/{reviewer["id"]}', headers=legal['headers']
        )

        assert resp.status_code == 204


class TestResettingIt:
    async def test_it_goes_back_to_what_igni_ships(self, client, legal):
        main = await _main(client, legal)
        path = f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}'
        await client.patch(
            path,
            json={'content': 'Mine.', 'model': 'igni-1.0-27b', 'agents': ['reviewer'], 'enabled': False},
            headers=legal['headers'],
        )

        resp = await client.post(f'{path}/reset', headers=legal['headers'])

        assert resp.status_code == 200, resp.text
        reset = next(e for e in resp.json()['entries'] if e['is_main'])
        assert (reset['content'], reset['model'], reset['agents'], reset['enabled']) == (SHIPPED, None, None, True)

    async def test_another_entry_has_no_default_to_go_back_to(self, client, legal):
        reviewer = next(e for e in await _entries(client, legal) if e['entry_name'] == 'reviewer')

        resp = await client.post(
            f'/portal/groups/{legal["group_id"]}/entries/{reviewer["id"]}/reset', headers=legal['headers']
        )

        assert resp.status_code == 409

    async def test_the_default_group_is_not_reset_either(self, client, legal):
        group = await DefaultGroup().ensure_for_org(legal['org_id'], created_by_user_id=legal['user_id'])
        rows = await GroupEntriesDB().list_entries(legal['org_id'], str(group.id))
        main_id = next(row.id for row in rows if row.is_main)

        resp = await client.post(f'/portal/groups/{group.id}/entries/{main_id}/reset', headers=legal['headers'])

        assert resp.status_code == 409


class TestThePackCarriesIt:
    async def test_as_an_agent_entry_marked_main_with_its_agents(self, client, legal):
        main = await _main(client, legal)
        await client.patch(
            f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}',
            json={'model': 'igni-1.0-27b', 'agents': ['reviewer']},
            headers=legal['headers'],
        )

        body = (await _pack(client, legal)).json()

        carried = [entry for entry in body['entries'] if entry.get('is_main')]
        assert carried == [
            {
                'kind': 'agents',
                'entry_name': MAIN_AGENT_NAME,
                'content': SHIPPED,
                'content_type': 'markdown',
                'enabled': True,
                'model': 'igni-1.0-27b',
                'source_url': None,
                'source_ref': None,
                'source_subdir': None,
                'is_main': True,
                'agents': ['reviewer'],
            }
        ]
        reviewer = next(entry for entry in body['entries'] if entry['entry_name'] == 'reviewer')
        assert (reviewer['is_main'], reviewer['agents']) == (False, None)

    async def test_the_signed_pack_carries_it_too(self, client, legal):
        body = (await _pack(client, legal)).json()

        signed = [entry for entry in _policy(body['signed_pack'])['entries'] if entry.get('is_main')]

        assert [(entry['entry_name'], entry['content'], entry['agents']) for entry in signed] == [
            (MAIN_AGENT_NAME, SHIPPED, None)
        ]

    async def test_an_edit_changes_the_etag_and_the_signature(self, client, legal):
        before = await _pack(client, legal)
        etag = before.headers['etag']
        assert (await _pack(client, legal, etag)).status_code == 304
        main = await _main(client, legal)

        await client.patch(
            f'/portal/groups/{legal["group_id"]}/entries/{main["id"]}',
            json={'content': '---\nname: igni\n---\nBe brief.'},
            headers=legal['headers'],
        )

        after = await _pack(client, legal, etag)
        assert after.status_code == 200
        assert after.headers['etag'] != etag
        signed = [entry for entry in _policy(after.json()['signed_pack'])['entries'] if entry.get('is_main')]
        assert signed[0]['content'] == '---\nname: igni\n---\nBe brief.'
