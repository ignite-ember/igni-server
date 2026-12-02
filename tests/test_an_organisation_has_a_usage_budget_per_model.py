"""The super admin gives an organisation a usage budget per model, per calendar day or month (UTC).

A budget counts tokens (input plus output), requests, or both. Requests
pass under it; once it is spent the next request is refused with 403 and a
plain sentence for the person, before anything is sent upstream, on the
OpenAI route and the Anthropic one alike. Use is counted when a call ends,
in Redis, for budgeted models only, and reseeded from the organisation's
usage rows when Redis has lost it. People, apps and spaces all spend the
organisation's budget. The organisation's admins see their use against it.
Each process holds an organisation's budgets for 30 seconds, none included.
"""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch

from cryptography.fernet import Fernet
import httpx
import pytest
import redis.asyncio as aioredis

from app.api.base_v1.schema.chat import CompletionUsage
from app.config import settings
from app.db.redis.keys import key
from app.db.sql.models.org_model_budget import OrgModelBudget
from app.db.sql.org_model_budgets import OrgModelBudgetDB
from app.db.sql.schemas.budget_period import BudgetPeriod
from app.services.ai.backend import BackendLease
from app.services.ai.budget_window import BudgetWindow
from app.services.ai.chat.schemas import UpstreamCompletion
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.model_budgets import ModelBudgets
from app.services.ai.org_budget_cache import OrgBudgetCache
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.chat_proxy import NO_BACKOFF, pools, SpyPool
from tests.cloud_fakes import FakeCloud, ScriptedProvider
from tests.cloud_world import CloudOrg, make_super_admin
from tests.conftest import audit_rows, auth_header

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'
MONTHS = (
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
)  # fmt: skip
#: Words Agno reads as a context-window error; the person-facing sentence must use none of them.
CONTEXT_WORDS = ('token limit', 'max_tokens', 'too many tokens', 'context', 'token')


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


class FakeModel:
    """The pool and the upstream: every completion reports 3 tokens in and 4 out."""

    def __init__(self) -> None:
        self.pool = AsyncMock()
        self.pool.acquire = AsyncMock(
            return_value=BackendLease(
                lease_id='l1', backend_id='gpu-01', api_key=None, base_url='http://gpu-01/v1', model='m'
            )
        )

    async def complete(self, *, lease, request) -> UpstreamCompletion:
        return UpstreamCompletion(usage=CompletionUsage(prompt_tokens=3, completion_tokens=4, total_tokens=7))


@pytest.fixture
def node(app):
    model = FakeModel()
    services = ChatServices(upstream=model)
    app.dependency_overrides[chat_services] = lambda: services
    yield model
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
async def acme(client) -> CloudOrg:
    """Acme, whose admin is also the super admin, as the one who sets budgets."""
    org = await CloudOrg(client).create()
    await make_super_admin(org.admin_id)
    return org


@pytest.fixture
async def redis():
    client = aioredis.from_url(settings.redis_url, decode_responses=True)
    yield client
    await client.aclose()


async def _chat(client, headers: dict[str, str], node: FakeModel, **body) -> httpx.Response:
    with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: node.pool):
        return await client.post(
            '/chat/completions', headers=headers, json={'messages': [{'role': 'user', 'content': 'hi'}], **body}
        )


async def _budget(client, org: CloudOrg, *budgets: dict) -> httpx.Response:
    return await client.put(
        f'/portal/orgs/{org.org_id}/model-budgets', json={'budgets': list(budgets)}, headers=org.admin
    )


def _this_months_sentence(model: str) -> str:
    now = datetime.now(timezone.utc)
    return f"Your organisation has used this month's allowance for {model}. It resets on 1 {MONTHS[now.month % 12]}."


async def _counters(redis, org_id: str) -> list[str]:
    return [found async for found in redis.scan_iter(match=key('usage', org_id) + ':*')]


class TestTheSuperAdminSetsThem:
    async def test_a_budget_is_set_and_shown_with_no_use_yet(self, client, acme):
        saved = await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_tokens': 1000})

        assert saved.status_code == 200, saved.text
        [budget] = saved.json()['budgets']
        assert (budget['model'], budget['period'], budget['max_tokens'], budget['max_requests']) == (
            'm',
            'month',
            1000,
            None,
        )
        assert (budget['used_tokens'], budget['used_requests']) == (0, 0)
        assert saved.json()['updated_by'] == 'admin@acme.com'
        [row] = [r for r in audit_rows(route='/v1/portal/orgs/{org_id}/model-budgets') if r['method'] == 'PUT']
        assert (row['target_type'], row['target_id']) == ('organization', acme.org_id)
        assert row['detail'] == {'budgets': ['m/month: tokens 1000, requests None']}

    async def test_an_org_admin_sees_them_and_cannot_set_them(self, client):
        org = await CloudOrg(client, slug='beta').create()
        _, member = await org.person('ada@beta.com')

        refused = await _budget(client, org, {'model': 'm', 'period': 'day', 'max_requests': 1})
        seen = await client.get(f'/portal/orgs/{org.org_id}/model-budgets', headers=org.admin)
        hidden = await client.get(f'/portal/orgs/{org.org_id}/model-budgets', headers=member)

        assert refused.status_code == 403
        assert (seen.status_code, seen.json()['budgets']) == (200, [])
        assert hidden.status_code == 403

    @pytest.mark.parametrize(
        'budgets',
        [
            [{'model': 'm', 'period': 'month'}],
            [{'model': 'm', 'period': 'week', 'max_tokens': 5}],
            [{'model': 'm', 'period': 'day', 'max_tokens': 0}],
            [{'model': 'm', 'period': 'day', 'max_tokens': 5}, {'model': 'm', 'period': 'day', 'max_requests': 1}],
        ],
        ids=['no-limit', 'no-such-period', 'zero', 'twice'],
    )
    async def test_a_budget_that_means_nothing_is_refused(self, client, acme, budgets):
        assert (await _budget(client, acme, *budgets)).status_code == 422

    async def test_an_unknown_organisation_is_not_found(self, client, acme):
        response = await client.put(
            '/portal/orgs/no-such-org/model-budgets',
            json={'budgets': [{'model': 'm', 'period': 'day', 'max_requests': 1}]},
            headers=acme.admin,
        )

        assert response.status_code == 404


class TestASpentBudgetRefuses:
    async def test_requests_pass_under_it_and_the_one_after_it_is_refused_with_the_sentence(self, client, acme, node):
        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 2})

        first = await _chat(client, acme.admin, node)
        second = await _chat(client, acme.admin, node)
        third = await _chat(client, acme.admin, node)

        assert (first.status_code, second.status_code, third.status_code) == (200, 200, 403)
        assert _this_months_sentence('m') in third.text
        assert node.pool.acquire.await_count == 3, 'a request naming no model learns it from its node'
        assert node.pool.release.await_count == 3, 'the refused one gives its node back'

    async def test_a_request_naming_the_model_is_refused_before_it_takes_a_node(self, client, acme, node):
        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 1})
        await _chat(client, acme.admin, node, model='m')

        refused = await _chat(client, acme.admin, node, model='m')

        assert refused.status_code == 403
        assert node.pool.acquire.await_count == 1

    async def test_a_token_budget_lets_running_calls_finish_and_refuses_the_next(self, client, acme, node):
        await _budget(client, acme, {'model': 'm', 'period': 'day', 'max_tokens': 10})

        statuses = [(await _chat(client, acme.admin, node)).status_code for _ in range(3)]
        listed = (await client.get(f'/portal/orgs/{acme.org_id}/model-budgets', headers=acme.admin)).json()

        assert statuses == [200, 200, 403]
        assert (listed['budgets'][0]['used_tokens'], listed['budgets'][0]['used_requests']) == (14, 2)

    async def test_the_sentence_never_reads_as_a_context_window_error(self, client, acme, node):
        await _budget(client, acme, {'model': 'm', 'period': 'day', 'max_requests': 1})
        await _chat(client, acme.admin, node)

        refused = await _chat(client, acme.admin, node)
        said = refused.json()['error']['message']

        assert said == "Your organisation has used today's allowance for m. It resets at midnight UTC."
        assert not [word for word in CONTEXT_WORDS if word in said.lower()]

    async def test_another_model_is_not_held_back(self, client, acme, node):
        await _budget(client, acme, {'model': 'other', 'period': 'day', 'max_requests': 1})

        assert [(await _chat(client, acme.admin, node)).status_code for _ in range(3)] == [200, 200, 200]

    async def test_apps_and_spaces_spend_the_organisations_budget(self, client, acme, node):
        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 2})
        app = await acme.app()
        app_headers = await acme.app_token(app)
        space = (await client.put(f'/apps/{app.client_id}/spaces/cust-1', headers=app_headers)).json()
        space_token = (
            await client.post(
                '/oauth/token',
                data={
                    'grant_type': EXCHANGE,
                    'subject_token': app_headers['Authorization'].removeprefix('Bearer '),
                    'subject_token_type': ACCESS,
                    'space': space['space_id'],
                },
            )
        ).json()['access_token']

        by_app = await _chat(client, app_headers, node)
        by_space = await _chat(client, auth_header(space_token), node)
        by_person = await _chat(client, acme.admin, node)

        assert (by_app.status_code, by_space.status_code, by_person.status_code) == (200, 200, 403)


class TestTheAnthropicRoute:
    @pytest.fixture
    def route(self, app):
        lease = BackendLease(
            lease_id='l',
            backend_id='claude',
            base_url='https://api.anthropic.com',
            model='claude',
            kind=BackendKind.ANTHROPIC,
            auth=AuthMethod.API_KEY,
            api_key='sk-ant',
        )
        message = {'type': 'message', 'content': [], 'usage': {'input_tokens': 5, 'output_tokens': 7}}
        pool = SpyPool(acquired=[], on=lease)
        provider = ScriptedProvider(*[httpx.Response(200, json=message) for _ in range(3)])
        upstream = MessagesUpstream(credentials=FakeCloud().credentials(), client_factory=provider)
        services = ChatServices(pools=pools(pool), messages_upstream=upstream, retry=NO_BACKOFF)  # type: ignore[arg-type]
        app.dependency_overrides[chat_services] = lambda: services
        yield pool, provider
        app.dependency_overrides.pop(chat_services, None)

    async def test_is_refused_the_same_way_in_anthropics_envelope(self, client, acme, route):
        pool, provider = route
        await _budget(client, acme, {'model': 'claude', 'period': 'month', 'max_requests': 1})
        body = {'model': 'claude', 'max_tokens': 64, 'messages': [{'role': 'user', 'content': 'hi'}]}

        first = await client.post('/messages', headers=acme.admin, json=body)
        second = await client.post('/messages', headers=acme.admin, json=body)

        assert (first.status_code, second.status_code) == (200, 403)
        assert second.json()['type'] == 'error'
        assert second.json()['error']['message'] == _this_months_sentence('claude')
        assert (len(provider.sent), pool.acquired) == (1, ['lease-1'])


class TestTheCount:
    async def test_an_organisation_without_a_budget_writes_no_counter(self, client, acme, node, redis):
        await _chat(client, acme.admin, node)

        assert await _counters(redis, acme.org_id) == []

    async def test_a_budgeted_model_is_counted_per_day_and_per_month(self, client, acme, node, redis):
        await _budget(
            client,
            acme,
            {'model': 'm', 'period': 'day', 'max_tokens': 1000},
            {'model': 'm', 'period': 'month', 'max_requests': 10},
        )

        await _chat(client, acme.admin, node)

        now = datetime.now(timezone.utc)
        day = key('usage', acme.org_id, 'm', 'day', now.strftime('%Y-%m-%d'))
        month = key('usage', acme.org_id, 'm', 'month', now.strftime('%Y-%m'))
        assert sorted(await _counters(redis, acme.org_id)) == sorted([day, month])
        assert await redis.hgetall(day) == {'tokens': '7', 'requests': '1'}
        assert 0 < await redis.ttl(day) <= 3 * 86400

    async def test_a_counter_redis_lost_is_reseeded_from_the_usage_rows(self, client, acme, node, redis):
        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 2})
        await _chat(client, acme.admin, node)
        await _chat(client, acme.admin, node)

        for counter in await _counters(redis, acme.org_id):
            await redis.delete(counter)
        refused = await _chat(client, acme.admin, node)

        assert refused.status_code == 403
        [counter] = await _counters(redis, acme.org_id)
        assert await redis.hgetall(counter) == {'tokens': '14', 'requests': '2'}

    async def test_a_new_day_and_a_new_month_start_from_nothing(self, client, acme, node):
        await _budget(
            client,
            acme,
            {'model': 'm', 'period': 'day', 'max_requests': 1},
            {'model': 'm', 'period': 'month', 'max_requests': 1},
        )
        late = datetime(2031, 12, 31, 23, 59, tzinfo=timezone.utc)
        early = datetime(2032, 1, 1, 0, 1, tzinfo=timezone.utc)

        before = await ModelBudgets(clock=lambda: late).refusal(acme.org_id, 'm')
        await ModelBudgets(clock=lambda: late).record(acme.org_id, 'm', tokens=7)
        spent = await ModelBudgets(clock=lambda: late).refusal(acme.org_id, 'm')
        afresh = await ModelBudgets(clock=lambda: early).refusal(acme.org_id, 'm')

        assert before is None
        assert spent is not None and spent.status_code == 403
        assert afresh is None


class Clock:
    """A monotonic clock the test moves."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock():
    """This process's budget cache, on a clock the test moves."""
    moved = Clock()
    OrgBudgetCache.forget()
    OrgBudgetCache(timer=moved)
    yield moved
    OrgBudgetCache.forget()


@pytest.fixture
def reads(monkeypatch):
    """Every read of an organisation's budget rows, by organisation."""
    seen: list[str] = []
    original = OrgModelBudgetDB.of

    async def counted(self, org_id: str) -> list[OrgModelBudget]:
        seen.append(org_id)
        return await original(self, org_id)

    monkeypatch.setattr(OrgModelBudgetDB, 'of', counted)
    return seen


class TestTheBudgetsAreCached:
    async def test_a_second_request_in_the_window_reads_no_budget(self, client, acme, node, clock, reads):
        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 5})
        reads.clear()

        first = await _chat(client, acme.admin, node)
        clock.now += 29
        second = await _chat(client, acme.admin, node)

        assert (first.status_code, second.status_code) == (200, 200)
        assert reads == [acme.org_id]

    async def test_an_organisation_without_budgets_is_cached_too(self, client, acme, node, clock, reads):
        statuses = [(await _chat(client, acme.admin, node)).status_code for _ in range(3)]

        assert statuses == [200, 200, 200]
        assert reads == [acme.org_id]

    async def test_a_change_here_is_seen_by_the_next_request(self, client, acme, node, clock):
        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 5})
        await _chat(client, acme.admin, node)

        await _budget(client, acme, {'model': 'm', 'period': 'month', 'max_requests': 1})
        refused = await _chat(client, acme.admin, node)

        assert refused.status_code == 403

    async def test_a_change_from_another_worker_is_seen_after_the_ttl(self, client, acme, node, clock):
        await _chat(client, acme.admin, node)
        await OrgModelBudgetDB().replace(
            acme.org_id, [OrgModelBudget(org_id=acme.org_id, model='m', period='month', max_requests=1)]
        )

        within = await _chat(client, acme.admin, node)
        clock.now += 31
        after = await _chat(client, acme.admin, node)

        assert (within.status_code, after.status_code) == (200, 403)


class TestThePeriods:
    @pytest.mark.parametrize(
        ('now', 'period', 'period_id', 'starts', 'resets'),
        [
            ('2026-12-31T23:59:59', 'day', '2026-12-31', '2026-12-31T00:00:00', '2027-01-01T00:00:00'),
            ('2026-12-15T08:00:00', 'month', '2026-12', '2026-12-01T00:00:00', '2027-01-01T00:00:00'),
            ('2028-02-29T12:00:00', 'month', '2028-02', '2028-02-01T00:00:00', '2028-03-01T00:00:00'),
        ],
        ids=['last-day-of-the-year', 'december', 'leap-february'],
    )
    async def test_a_period_is_the_utc_calendar_day_or_month(self, now, period, period_id, starts, resets):
        window = BudgetWindow.of(BudgetPeriod(period), datetime.fromisoformat(now).replace(tzinfo=timezone.utc))

        assert window.period_id == period_id
        assert window.starts_at == datetime.fromisoformat(starts).replace(tzinfo=timezone.utc)
        assert window.resets_at == datetime.fromisoformat(resets).replace(tzinfo=timezone.utc)

    async def test_the_month_sentence_names_the_day_it_resets(self):
        window = BudgetWindow.of(BudgetPeriod.MONTH, datetime(2026, 12, 2, tzinfo=timezone.utc))

        assert window.refusal_sentence('claude-opus-5-5') == (
            "Your organisation has used this month's allowance for claude-opus-5-5. It resets on 1 January."
        )
