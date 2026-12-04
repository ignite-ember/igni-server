"""An agent file igni-core would refuse is refused when it is saved.

A group's main prompt had `{{PERSISTING}}` inside `<!-- section:memory -->`.
The server saved it; in the VM igni-core refused it ("section:persisting
opens inside section:memory") and no session in the group could start.
The server now holds a group's agent files to the core's marker rules, with
`{{PERSISTING}}` expanded, on create and on edit, and says what is wrong.
"""

from __future__ import annotations

import pytest

from app.services.portal.prompt_markers import PromptMarkers
from tests.conftest import add_member, auth_header, create_org, create_user, make_token

_HEADER = '---\nname: reviewer\ndescription: Reviews\n---\n'
_GOOD = _HEADER + '<!-- section:memory -->\nRemember.\n<!-- /section:memory -->\n{{PERSISTING}}\n'
_PERSISTING_INSIDE = _HEADER + '<!-- section:memory -->\n{{PERSISTING}}\n<!-- /section:memory -->\n'


@pytest.mark.parametrize(
    ('text', 'problem'),
    [
        (_GOOD, None),
        ('No markers at all.', None),
        (_PERSISTING_INSIDE, 'section:persisting opens inside section:memory'),
        (
            '<!-- section:a -->\n<!-- section:b -->\n<!-- /section:b -->\n<!-- /section:a -->',
            'section:b opens inside section:a',
        ),
        ('<!-- section:a -->\ntext', 'section:a is never closed'),
        ('<!-- /section:a -->', '/section:a closes nothing that is open'),
        ('<!-- section:a -->\n<!-- /section:b -->', '/section:b closes nothing that is open'),
    ],
)
def test_the_markers_are_read_as_igni_core_reads_them(text: str, problem: str | None) -> None:
    assert PromptMarkers.problem(text) == problem


def test_the_yaml_header_is_not_read_for_markers() -> None:
    assert PromptMarkers.problem('---\nname: x\nnote: "<!-- section:a -->"\n---\nBody.') is None


@pytest.fixture
async def admin_headers(db):
    await create_user(db, user_id='admin-1', email='admin@test.com')
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme')
    await add_member(db, org_id=str(org.id), user_id='admin-1', role='admin')
    return auth_header(make_token('admin-1', org_id=str(org.id)))


@pytest.fixture
async def group(client, admin_headers):
    resp = await client.post('/portal/groups', json={'name': 'ABB-QA'}, headers=admin_headers)
    return resp.json()['id']


async def _create(client, headers, group, content: str):
    return await client.post(
        f'/portal/groups/{group}/entries',
        json={'kind': 'agents', 'entry_name': 'reviewer', 'content': content, 'content_type': 'markdown'},
        headers=headers,
    )


async def test_creating_an_unreadable_agent_is_refused_saying_why(client, admin_headers, group):
    resp = await _create(client, admin_headers, group, _PERSISTING_INSIDE)

    assert resp.status_code == 422, resp.text
    assert 'section:persisting opens inside section:memory' in resp.text


async def test_editing_an_agent_into_an_unreadable_one_is_refused(client, admin_headers, group):
    created = await _create(client, admin_headers, group, _GOOD)
    entry_id = next(e['id'] for e in created.json()['entries'] if e['entry_name'] == 'reviewer')

    resp = await client.patch(
        f'/portal/groups/{group}/entries/{entry_id}', json={'content': _PERSISTING_INSIDE}, headers=admin_headers
    )

    assert resp.status_code == 422, resp.text
    assert 'opens inside' in resp.text


async def test_a_readable_agent_is_saved(client, admin_headers, group):
    resp = await _create(client, admin_headers, group, _GOOD)

    assert resp.status_code == 201, resp.text
