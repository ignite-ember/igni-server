"""The portal's most-used models: tokens and requests per model, over a window, for one person or the team.

`GET /portal/usage/models` follows `/portal/usage`: `personal` is the
caller's own use, `team` the organisation's and only for its admins.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import update

from app.db.sql.chat_usage import ChatUsageDB
from app.db.sql.models.chat_usage import ChatUsage
from tests.conftest import add_member, auth_header, create_org, create_user, make_token

_PATH = '/portal/usage/models'


@pytest.fixture
async def acme(db) -> tuple[str, dict[str, str], dict[str, str]]:
    """Acme, its admin Ada and its member Max: the organisation's id and each one's headers."""
    await create_user(db, user_id='ada', email='ada@acme.com')
    await create_user(db, user_id='max', email='max@acme.com')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme')
    org_id = str(org.id)
    await add_member(db, org_id, 'max')
    return org_id, auth_header(make_token('ada', org_id=org_id)), auth_header(make_token('max', org_id=org_id))


async def _use(org_id: str, user_id: str, model: str, tokens: int, *, times: int = 1) -> None:
    for _ in range(times):
        await ChatUsageDB().log(
            user_id=user_id,
            org_id=org_id,
            model=model,
            input_tokens=tokens // 4,
            output_tokens=tokens - tokens // 4,
            total_tokens=tokens,
            duration=1.0,
            stream=False,
        )


def _models(body: dict) -> list[tuple[str, int, int]]:
    return [(m['model'], m['total_tokens'], m['request_count']) for m in body['models']]


async def test_each_model_is_summed_and_the_busiest_comes_first(client, acme) -> None:
    org_id, ada, _ = acme
    await _use(org_id, 'ada', 'small', 100, times=3)
    await _use(org_id, 'ada', 'large', 1000)
    await _use(org_id, 'ada', 'medium', 300)

    body = (await client.get(_PATH, headers=ada)).json()

    assert _models(body) == [('large', 1000, 1), ('small', 300, 3), ('medium', 300, 1)]
    assert body['models'][0]['input_tokens'] + body['models'][0]['output_tokens'] == 1000
    assert (body['days'], body['scope']) == (30, 'personal')


async def test_personal_is_the_callers_own_and_team_is_everybodys(client, acme) -> None:
    org_id, ada, max_ = acme
    await _use(org_id, 'ada', 'large', 1000)
    await _use(org_id, 'max', 'small', 10, times=2)

    mine = (await client.get(_PATH, headers=max_)).json()
    team = (await client.get(_PATH, params={'scope': 'team'}, headers=ada)).json()

    assert _models(mine) == [('small', 20, 2)]
    assert _models(team) == [('large', 1000, 1), ('small', 20, 2)]


async def test_a_member_is_refused_the_team(client, acme) -> None:
    _, _, max_ = acme

    response = await client.get(_PATH, params={'scope': 'team'}, headers=max_)

    assert response.status_code == 403


async def test_the_window_leaves_older_use_out(client, acme, org_db) -> None:
    org_id, ada, _ = acme
    await _use(org_id, 'ada', 'old', 500)
    async with org_db(org_id) as session:
        await session.execute(
            update(ChatUsage)
            .where(ChatUsage.model == 'old')
            .values(created_at=datetime.now(timezone.utc) - timedelta(days=10))
        )
    await _use(org_id, 'ada', 'new', 50)

    week = (await client.get(_PATH, params={'days': 7}, headers=ada)).json()
    month = (await client.get(_PATH, params={'days': 30}, headers=ada)).json()

    assert _models(week) == [('new', 50, 1)]
    assert _models(month) == [('old', 500, 1), ('new', 50, 1)]


async def test_the_limit_keeps_the_busiest(client, acme) -> None:
    org_id, ada, _ = acme
    for n, model in enumerate(['a', 'b', 'c', 'd']):
        await _use(org_id, 'ada', model, 10 * (n + 1))

    body = (await client.get(_PATH, params={'limit': 2}, headers=ada)).json()

    assert [m['model'] for m in body['models']] == ['d', 'c']


async def test_another_organisations_use_is_not_counted(client, acme, db) -> None:
    _, ada, _ = acme
    await create_user(db, user_id='eve', email='eve@globex.com')
    globex = await create_org(db, owner_user_id='eve', slug='globex', display_name='Globex')
    await _use(str(globex.id), 'eve', 'theirs', 999)

    body = (await client.get(_PATH, params={'scope': 'team'}, headers=ada)).json()

    assert body['models'] == []


@pytest.mark.parametrize('params', [{'days': 0}, {'days': 366}, {'limit': 0}, {'limit': 51}, {'scope': 'org'}])
async def test_out_of_range_asks_are_refused(client, acme, params) -> None:
    _, ada, _ = acme

    assert (await client.get(_PATH, params=params, headers=ada)).status_code == 422


async def test_nobody_signed_in_is_refused(client) -> None:
    assert (await client.get(_PATH)).status_code == 401
