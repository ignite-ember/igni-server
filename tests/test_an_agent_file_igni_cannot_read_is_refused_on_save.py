"""An agent file igni-core would refuse is refused when it is saved.

Its front matter too: igni-core's agent loader refuses a file with no front
matter, front matter that is not a YAML mapping, no `name` or `description`,
or an `mcp_servers` that is neither a list of names nor "none". The main
agent keeps only its body, so its front matter is never held to those.

A group's main prompt had `{{PERSISTING}}` inside `<!-- section:memory -->`.
The server saved it; in the VM igni-core refused it ("section:persisting
opens inside section:memory") and no session in the group could start.
The server now holds a group's agent files to the core's marker rules, with
`{{PERSISTING}}` expanded, on create and on edit, and says what is wrong.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.services.portal.agent_front_matter import AgentFrontMatter
from app.services.portal.main_agent_seed import MAIN_AGENT_FILE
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


@pytest.mark.parametrize(
    ('text', 'problem'),
    [
        (_GOOD, None),
        ('---\nname: r\ndescription: d\nmcp_servers: none\n---\n', None),
        ('---\nname: r\ndescription: d\nmcp_servers: " None "\n---\n', None),
        ('---\nname: r\ndescription: d\nmcp_servers: [github, jira]\n---\n', None),
        ('---\nname: r\ndescription: d\nmcp_servers: []\n---\n', None),
        ('---\nname: r\ndescription: d\nmcp_servers:\n---\n', None),
        ('---\nname: r\ndescription: d\nmcp_servers: ""\n---\n', None),
        ('---\nname: r\ndescription: d\nmcp_servers: {}\n---\n', None),
        ('No front matter at all.', 'it has no front matter between --- lines'),
        ('---\nname: [r\n---\nBody.', 'its front matter is not valid YAML'),
        ('---\n- name\n- description\n---\nBody.', 'its front matter is not a set of key: value lines'),
        ('---\ndescription: d\n---\nBody.', 'its front matter has no name'),
        ('---\nname: r\n---\nBody.', 'its front matter has no description'),
        ('---\nname: 7\ndescription: d\n---\nBody.', 'its name is not text'),
        ('---\nname: r\ndescription:\n---\nBody.', 'its description is not text'),
        (
            '---\nname: r\ndescription: d\nmcp_servers: github\n---\n',
            'mcp_servers is neither a list of server names nor "none"',
        ),
        (
            '---\nname: r\ndescription: d\nmcp_servers: [1]\n---\n',
            'mcp_servers is neither a list of server names nor "none"',
        ),
        (
            '---\nname: r\ndescription: d\nmcp_servers: {a: b}\n---\n',
            'mcp_servers is neither a list of server names nor "none"',
        ),
    ],
)
def test_the_front_matter_is_read_as_igni_core_loads_an_agent(text: str, problem: str | None) -> None:
    assert AgentFrontMatter.problem(text) == problem


@pytest.mark.parametrize(
    'path', sorted(p for p in MAIN_AGENT_FILE.parent.glob('*.md') if p != MAIN_AGENT_FILE), ids=lambda p: p.stem
)
def test_every_agent_igni_ships_is_readable(path: Path) -> None:
    text = path.read_text(encoding='utf-8')

    assert (AgentFrontMatter.problem(text), PromptMarkers.problem(text)) == (None, None)


def test_the_main_agent_igni_ships_has_readable_markers() -> None:
    assert PromptMarkers.problem(MAIN_AGENT_FILE.read_text(encoding='utf-8')) is None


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


async def test_creating_an_agent_without_a_description_is_refused_saying_why(client, admin_headers, group):
    resp = await _create(client, admin_headers, group, '---\nname: reviewer\n---\nBody.')

    assert resp.status_code == 422, resp.text
    assert resp.json()['detail'] == 'igni cannot read this agent file: its front matter has no description.'


async def test_editing_an_agent_into_broken_yaml_is_refused(client, admin_headers, group):
    created = await _create(client, admin_headers, group, _GOOD)
    entry_id = next(e['id'] for e in created.json()['entries'] if e['entry_name'] == 'reviewer')

    resp = await client.patch(
        f'/portal/groups/{group}/entries/{entry_id}',
        json={'content': '---\nname: [reviewer\n---\nBody.'},
        headers=admin_headers,
    )

    assert resp.status_code == 422, resp.text
    assert 'not valid YAML' in resp.text


async def test_the_main_agent_may_be_saved_without_front_matter(client, admin_headers, group):
    """igni-core keeps only the main agent's body, so it is not held to an agent's front matter."""
    created = await _create(client, admin_headers, group, _GOOD)
    main_id = next(e['id'] for e in created.json()['entries'] if e['is_main'])

    resp = await client.patch(
        f'/portal/groups/{group}/entries/{main_id}', json={'content': 'You are igni.'}, headers=admin_headers
    )

    assert resp.status_code == 200, resp.text


async def test_the_main_agent_is_still_held_to_the_markers(client, admin_headers, group):
    created = await _create(client, admin_headers, group, _GOOD)
    main_id = next(e['id'] for e in created.json()['entries'] if e['is_main'])

    resp = await client.patch(
        f'/portal/groups/{group}/entries/{main_id}', json={'content': '<!-- section:a -->'}, headers=admin_headers
    )

    assert resp.status_code == 422, resp.text
    assert 'section:a is never closed' in resp.text
