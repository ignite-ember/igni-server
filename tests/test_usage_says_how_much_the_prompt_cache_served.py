"""Home's usage totals and team list say how much of the input the prompt cache served.

`GET /portal/usage` sums the window's cache reads and writes for the caller
or the organisation, and `GET /portal/team` each member's over its 30 days.
Beside each read is the input of the requests whose provider reported its
cache — what the read is a share of — so a provider that says nothing does
not dilute the share, and with nothing reported all three are null, not 0.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import update

from app.db.sql.chat_usage import ChatUsageDB
from app.db.sql.models.chat_usage import ChatUsage
from tests.conftest import add_member, auth_header, create_org, create_user, make_token

_TOTALS = ('total_cache_read_tokens', 'total_cache_write_tokens', 'total_cache_reported_input_tokens')
_MEMBER = ('cache_read_tokens', 'cache_write_tokens', 'cache_reported_input_tokens')


@pytest.fixture
async def acme(db) -> tuple[str, dict[str, str], dict[str, str]]:
    """Acme, its admin Ada and its member Max: the organisation's id and each one's headers."""
    await create_user(db, user_id='ada', email='ada@acme.com')
    await create_user(db, user_id='max', email='max@acme.com')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme', domains=('acme.com',))
    org_id = str(org.id)
    await add_member(db, org_id, 'max')
    return org_id, auth_header(make_token('ada', org_id=org_id)), auth_header(make_token('max', org_id=org_id))


async def _ask(
    org_id: str, user_id: str, *, prompt: int, read: int | None, write: int | None = None, model: str = 'claude'
) -> None:
    await ChatUsageDB().log(
        user_id=user_id,
        org_id=org_id,
        model=model,
        input_tokens=prompt,
        output_tokens=10,
        total_tokens=prompt + 10,
        duration=1.0,
        stream=False,
        cache_read_tokens=read,
        cache_write_tokens=write,
    )


def _totals(body: dict) -> tuple[int | None, ...]:
    return tuple(body[k] for k in _TOTALS)


async def _members(client, headers: dict[str, str]) -> dict[str, tuple[int | None, ...]]:
    body = (await client.get('/portal/team', headers=headers)).json()
    return {m['user_id']: tuple(m[k] for k in _MEMBER) for m in body['members']}


async def test_the_totals_sum_every_reported_read_and_write(client, acme) -> None:
    org_id, ada, _ = acme
    await _ask(org_id, 'ada', prompt=10_000, read=9_000, write=800)
    await _ask(org_id, 'ada', prompt=12_000, read=11_000, write=900, model='gpt-5.1')

    body = (await client.get('/portal/usage', headers=ada)).json()

    assert _totals(body) == (20_000, 1_700, 22_000)


async def test_input_whose_provider_said_nothing_is_left_out_of_what_the_read_is_a_share_of(client, acme) -> None:
    org_id, ada, _ = acme
    await _ask(org_id, 'ada', prompt=4_000, read=3_000)
    await _ask(org_id, 'ada', prompt=50_000, read=None, model='qwen')

    body = (await client.get('/portal/usage', headers=ada)).json()

    assert body['total_input_tokens'] == 54_000
    assert _totals(body) == (3_000, None, 4_000)


async def test_a_reported_read_of_nothing_counts_its_input(client, acme) -> None:
    """A provider that says 0 was read is a cache that missed, unlike one that says nothing."""
    org_id, ada, _ = acme
    await _ask(org_id, 'ada', prompt=4_000, read=0, write=4_000)

    body = (await client.get('/portal/usage', headers=ada)).json()

    assert _totals(body) == (0, 4_000, 4_000)


async def test_nothing_reported_is_null_not_zero(client, acme) -> None:
    org_id, ada, _ = acme
    await _ask(org_id, 'ada', prompt=4_000, read=None)

    assert _totals((await client.get('/portal/usage', headers=ada)).json()) == (None, None, None)


async def test_no_use_at_all_is_null_too(client, acme) -> None:
    _, ada, _ = acme

    assert _totals((await client.get('/portal/usage', headers=ada)).json()) == (None, None, None)


async def test_personal_is_the_callers_own_and_team_is_the_organisations(client, acme) -> None:
    org_id, ada, max_ = acme
    await _ask(org_id, 'ada', prompt=10_000, read=9_000)
    await _ask(org_id, 'max', prompt=2_000, read=500)

    mine = (await client.get('/portal/usage', headers=max_)).json()
    team = (await client.get('/portal/usage', params={'scope': 'team'}, headers=ada)).json()

    assert _totals(mine) == (500, None, 2_000)
    assert _totals(team) == (9_500, None, 12_000)


async def test_another_organisations_cache_is_not_counted(client, acme, db) -> None:
    _, ada, _ = acme
    await create_user(db, user_id='eve', email='eve@globex.com')
    globex = await create_org(db, owner_user_id='eve', slug='globex', display_name='Globex', domains=('globex.com',))
    await _ask(str(globex.id), 'eve', prompt=10_000, read=9_000)

    team = (await client.get('/portal/usage', params={'scope': 'team'}, headers=ada)).json()

    assert _totals(team) == (None, None, None)
    assert await _members(client, ada) == {'ada': (None, None, None), 'max': (None, None, None)}


async def test_each_member_is_shown_what_the_cache_served_them(client, acme) -> None:
    org_id, ada, _ = acme
    await _ask(org_id, 'ada', prompt=10_000, read=9_000, write=700)
    await _ask(org_id, 'ada', prompt=30_000, read=None, model='qwen')
    await _ask(org_id, 'max', prompt=1_000, read=None, model='qwen')

    assert await _members(client, ada) == {'ada': (9_000, 700, 10_000), 'max': (None, None, None)}


async def test_a_members_cache_is_counted_over_the_lists_window_only(client, acme, org_db) -> None:
    """Older use still says when they were last active, but its cache is outside the 30 days."""
    org_id, ada, _ = acme
    await _ask(org_id, 'max', prompt=8_000, read=8_000, write=100, model='old')
    async with org_db(org_id) as session:
        await session.execute(
            update(ChatUsage)
            .where(ChatUsage.model == 'old')
            .values(created_at=datetime.now(timezone.utc) - timedelta(days=45))
        )
    await _ask(org_id, 'max', prompt=1_000, read=250)

    members = await _members(client, ada)
    body = (await client.get('/portal/team', headers=ada)).json()

    assert members['max'] == (250, None, 1_000)
    assert next(m for m in body['members'] if m['user_id'] == 'max')['total_requests'] == 1
