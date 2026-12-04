"""Laya scales across replicas: the relay balances, retries a busy replica, and splits the pools.

`DECISIONS_URL` (and the guard's and extensions' own URLs) may list
several replicas; each call starts at the next, and a replica that
cannot be reached or answers `503` is left for another, with a short
wait honouring its `Retry-After` before one is asked again. The Bypass
guard's checks go to `DECISIONS_GUARD_URL`, extensions' to
`DECISIONS_EXTENSIONS_URL`, both defaulting to `DECISIONS_URL`. Each
relayed decision leaves an audit row with who asked, which checkpoint,
how many questions and how long — never the texts.
"""

from __future__ import annotations

from collections.abc import Callable
import itertools
import json

import httpx
import pytest

from app.api.base_v1.endpoints.cloud import decisions as decisions_endpoints
from app.config import settings
from app.services.decisions.call_facts import DecisionCallFacts
from app.services.decisions.relay import DecisionsRelay
from app.services.decisions.relayed_answer import RelayedAnswer
from app.services.decisions.targets import DecisionsTargets
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

SECRET_TEXT = 'rm -rf /srv/payroll-2026'
PREDICT = {
    'state': {'tool_call': SECRET_TEXT},
    'questions': [
        {'id': 'destructive', 'kind': 'noul', 'question': 'Would `tool_call` delete data?'},
        {'id': 'exfiltration', 'kind': 'noul', 'question': 'Would `tool_call` send secrets?'},
    ],
    'model': 'typed-decisions',
}
DECIDE = {
    'request': {
        'contexts': [{'text': SECRET_TEXT}, {'text': 'bonjour'}, {'text': 'hello'}],
        'questions': [{'id': 'urgent', 'kind': 'noul', 'question': 'Is `text` urgent?'}],
    }
}
OK = {'result': {'answers': {'destructive': {'noul': 0.91}}, 'routing': {'model': 'typed-decisions'}}}
DECIDED = {
    'results': [
        {'answers': {}, 'routing': {'model': 'english'}},
        {'answers': {}, 'routing': {'model': 'multilingual'}},
        {'answers': {}, 'routing': {'model': 'english'}},
    ]
}
Answer = Callable[[httpx.Request], httpx.Response]


def busy(retry_after: str | None = '1') -> httpx.Response:
    headers = {'retry-after': retry_after} if retry_after is not None else {}
    return httpx.Response(503, json={'error': 'unavailable', 'detail': 'busy'}, headers=headers)


class Replicas:
    """Decisions replicas by host: each answers from its own script, in order, and records what it was sent."""

    def __init__(self, **scripts: list[httpx.Response | Exception]) -> None:
        self.scripts = {host: list(script) for host, script in scripts.items()}
        self.asked: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        self.asked.append(host)
        script = self.scripts[host]
        step = script.pop(0) if len(script) > 1 else script[0]
        if isinstance(step, Exception):
            raise step
        return step


class Sleeps:
    def __init__(self) -> None:
        self.waits: list[float] = []

    async def __call__(self, seconds: float) -> None:
        self.waits.append(seconds)


@pytest.fixture(autouse=True)
def fresh_turn(monkeypatch):
    monkeypatch.setattr(DecisionsRelay, '_turn', itertools.count())
    monkeypatch.setattr(settings, 'decisions_secret', 'server-secret')
    monkeypatch.setattr(settings, 'decisions_guard_url', '')
    monkeypatch.setattr(settings, 'decisions_extensions_url', '')


def relay(replicas: Replicas, sleeps: Sleeps | None = None) -> DecisionsRelay:
    return DecisionsRelay(transport=httpx.MockTransport(replicas), sleep=sleeps or Sleeps())


async def ask(
    replicas: Replicas, url: str, monkeypatch, sleeps: Sleeps | None = None, route: str = 'predict'
) -> RelayedAnswer:
    monkeypatch.setattr(settings, 'decisions_url', url)
    return await relay(replicas, sleeps).forward(route, json.dumps(PREDICT).encode())  # type: ignore[arg-type]


# ── balancing and retrying ──────────────────────────────────────────


async def test_each_call_starts_at_the_next_listed_replica(monkeypatch):
    replicas = Replicas(a=[httpx.Response(200, json=OK)], b=[httpx.Response(200, json=OK)])
    for _ in range(4):
        await ask(replicas, 'http://a:8730, http://b:8730/', monkeypatch)

    assert replicas.asked == ['a', 'b', 'a', 'b']


async def test_a_busy_replica_hands_the_call_to_the_next_at_once(monkeypatch):
    replicas = Replicas(a=[busy('300')], b=[httpx.Response(200, json=OK)])
    sleeps = Sleeps()

    answer = await ask(replicas, 'http://a:8730,http://b:8730', monkeypatch, sleeps)

    assert (answer.status, answer.attempts, json.loads(answer.body)) == (200, 2, OK)
    assert replicas.asked == ['a', 'b']
    assert sleeps.waits == []


async def test_an_unreachable_replica_hands_the_call_on(monkeypatch):
    replicas = Replicas(a=[httpx.ConnectError('refused')], b=[httpx.Response(200, json=OK)])

    answer = await ask(replicas, 'http://a:8730,http://b:8730', monkeypatch)

    assert (answer.status, answer.attempts) == (200, 2)


async def test_one_name_behind_a_balancer_is_asked_again_after_its_retry_after(monkeypatch):
    replicas = Replicas(a=[busy('1'), httpx.Response(200, json=OK)])
    sleeps = Sleeps()

    answer = await ask(replicas, 'http://a:8730', monkeypatch, sleeps)

    assert (answer.status, answer.attempts) == (200, 2)
    assert sleeps.waits == [1.0]


async def test_a_long_retry_after_is_waited_only_briefly_and_passed_back_in_the_end(monkeypatch):
    replicas = Replicas(a=[busy('300')])
    sleeps = Sleeps()

    answer = await ask(replicas, 'http://a:8730', monkeypatch, sleeps)

    assert (answer.status, answer.retry_after, answer.attempts) == (503, '300', DecisionsRelay.ATTEMPTS)
    assert sleeps.waits == [DecisionsRelay.MAX_BACKOFF_S] * (DecisionsRelay.ATTEMPTS - 1)
    assert json.loads(answer.body)['detail'] == 'busy'


@pytest.mark.parametrize('retry_after', [None, 'Wed, 21 Oct 2026 07:28:00 GMT', '-5'])
async def test_no_usable_retry_after_is_a_short_pause(monkeypatch, retry_after):
    sleeps = Sleeps()

    await ask(Replicas(a=[busy(retry_after), httpx.Response(200, json=OK)]), 'http://a:8730', monkeypatch, sleeps)

    assert sleeps.waits == [DecisionsRelay.BACKOFF_S if retry_after != '-5' else 0.0]


async def test_an_unreachable_single_service_pauses_briefly_not_for_its_own_wait(monkeypatch):
    sleeps = Sleeps()

    answer = await ask(Replicas(a=[httpx.ConnectError('refused')]), 'http://a:8730', monkeypatch, sleeps)

    assert (answer.status, answer.retry_after, answer.attempts) == (503, '30', DecisionsRelay.ATTEMPTS)
    assert sleeps.waits == [DecisionsRelay.BACKOFF_S] * (DecisionsRelay.ATTEMPTS - 1)
    assert 'could not reach' in json.loads(answer.body)['detail']


async def test_more_replicas_than_attempts_are_each_asked_once(monkeypatch):
    hosts = 'abcde'
    replicas = Replicas(**{host: [busy('1')] for host in hosts})
    sleeps = Sleeps()

    answer = await ask(replicas, ','.join(f'http://{h}:8730' for h in hosts), monkeypatch, sleeps)

    assert sorted(replicas.asked) == list(hosts)
    assert (answer.status, answer.attempts, sleeps.waits) == (503, 5, [])


async def test_a_read_that_timed_out_is_not_asked_again(monkeypatch):
    replicas = Replicas(a=[httpx.ReadTimeout('slow')], b=[httpx.Response(200, json=OK)])

    answer = await ask(replicas, 'http://a:8730,http://b:8730', monkeypatch)

    assert (answer.status, answer.attempts, replicas.asked) == (503, 1, ['a'])
    assert 'ReadTimeout' in json.loads(answer.body)['detail']


async def test_a_refused_secret_is_not_tried_elsewhere(monkeypatch):
    replicas = Replicas(a=[httpx.Response(401, json={})], b=[httpx.Response(200, json=OK)])

    answer = await ask(replicas, 'http://a:8730,http://b:8730', monkeypatch)

    assert (answer.status, replicas.asked) == (503, ['a'])
    assert 'secret was refused' in json.loads(answer.body)['detail']


async def test_another_error_status_is_passed_back_without_a_retry(monkeypatch):
    replicas = Replicas(a=[httpx.Response(422, json={'detail': []})], b=[httpx.Response(200, json=OK)])

    answer = await ask(replicas, 'http://a:8730,http://b:8730', monkeypatch)

    assert (answer.status, replicas.asked) == (422, ['a'])


async def test_every_attempt_opens_its_own_connection(monkeypatch):
    clients: list[httpx.AsyncClient] = []
    original = httpx.AsyncClient.__init__

    def counting(self, *args, **kwargs):
        clients.append(self)
        original(self, *args, **kwargs)

    monkeypatch.setattr(httpx.AsyncClient, '__init__', counting)

    await ask(Replicas(a=[busy('0'), busy('0'), httpx.Response(200, json=OK)]), 'http://a:8730', monkeypatch)

    assert len({id(c) for c in clients}) == 3


# ── the guard's pool and the extensions' pool ───────────────────────


def test_both_pools_default_to_decisions_url(monkeypatch):
    monkeypatch.setattr(settings, 'decisions_url', ' http://one:8730/ , ,http://two:8730')

    assert DecisionsTargets.for_route('predict') == ['http://one:8730', 'http://two:8730']
    assert DecisionsTargets.for_route('decide') == ['http://one:8730', 'http://two:8730']
    assert DecisionsTargets.for_route('health') == ['http://one:8730', 'http://two:8730']


def test_the_guard_s_checks_and_extensions_decisions_go_to_their_own_pools(monkeypatch):
    monkeypatch.setattr(settings, 'decisions_url', 'http://shared:8730')
    monkeypatch.setattr(settings, 'decisions_guard_url', 'http://approvals:8730')
    monkeypatch.setattr(settings, 'decisions_extensions_url', 'http://ext-1:8730,http://ext-2:8730')

    assert DecisionsTargets.for_route('predict') == ['http://approvals:8730']
    assert DecisionsTargets.for_route('health') == ['http://approvals:8730']
    assert DecisionsTargets.for_route('decide') == ['http://ext-1:8730', 'http://ext-2:8730']


def test_one_pool_set_leaves_the_other_on_decisions_url(monkeypatch):
    monkeypatch.setattr(settings, 'decisions_url', 'http://shared:8730')
    monkeypatch.setattr(settings, 'decisions_guard_url', 'http://approvals:8730')

    assert DecisionsTargets.for_route('decide') == ['http://shared:8730']


async def test_a_relayed_call_reaches_its_pool(monkeypatch):
    monkeypatch.setattr(settings, 'decisions_guard_url', 'http://approvals:8730')
    monkeypatch.setattr(settings, 'decisions_extensions_url', 'http://extensions:8730')
    replicas = Replicas(approvals=[httpx.Response(200, json=OK)], extensions=[httpx.Response(200, json=DECIDED)])

    await ask(replicas, '', monkeypatch, route='predict')
    await ask(replicas, '', monkeypatch, route='decide')
    await ask(replicas, '', monkeypatch, route='health')

    assert replicas.asked == ['approvals', 'extensions', 'approvals']


async def test_with_no_pool_at_all_it_says_so(monkeypatch):
    answer = await ask(Replicas(), '  ', monkeypatch)

    assert (answer.status, answer.retry_after) == (503, '300')


# ── the audit row ───────────────────────────────────────────────────


def test_the_facts_are_counts_and_checkpoint_names_only():
    predict = DecisionCallFacts.read(
        'predict', json.dumps(PREDICT).encode(), RelayedAnswer(status=200, body=json.dumps(OK).encode())
    )
    decide = DecisionCallFacts.read(
        'decide', json.dumps(DECIDE).encode(), RelayedAnswer(status=200, body=json.dumps(DECIDED).encode())
    )
    refused = DecisionCallFacts.read('decide', json.dumps(DECIDE).encode(), RelayedAnswer(status=503, body=b'{}'))

    assert predict.model_dump() == {'checkpoints': ['typed-decisions'], 'questions': 2, 'contexts': 1}
    assert decide.model_dump() == {'checkpoints': ['english', 'multilingual'], 'questions': 1, 'contexts': 3}
    assert refused.checkpoints == []


@pytest.mark.parametrize('body', [b'', b'not json', b'[1, 2]', b'{"model": 7, "questions": "x"}'])
def test_a_body_it_cannot_read_is_counted_as_nothing(body):
    facts = DecisionCallFacts.read('predict', body, RelayedAnswer(status=422, body=b'[]'))

    assert (facts.checkpoints, facts.questions) == ([], 0)


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
def service(monkeypatch) -> Replicas:
    replicas = Replicas(
        decisions=[httpx.Response(200, json=OK)], extensions=[httpx.Response(200, json=DECIDED)], down=[busy('300')]
    )
    monkeypatch.setattr(settings, 'decisions_url', 'http://decisions:8730')
    monkeypatch.setattr(settings, 'decisions_extensions_url', 'http://extensions:8730')
    monkeypatch.setattr(
        decisions_endpoints,
        'DecisionsRelay',
        lambda: DecisionsRelay(transport=httpx.MockTransport(replicas), sleep=Sleeps()),
    )
    return replicas


def _rows(route: str) -> list[dict]:
    return [r for r in audit_rows(method='POST') if r['route'].endswith(f'/decisions/{route}')]


async def test_a_guard_check_leaves_a_row_naming_who_asked_and_never_the_text(client, acme, service):
    user_id, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 200
    (row,) = _rows('predict')
    detail = row['detail']
    assert row['org_id'] == acme.org_id
    assert detail['producer'] == 'person'
    assert detail['route'] == 'predict'
    assert detail['checkpoints'] == ['typed-decisions']
    assert (detail['questions'], detail['contexts'], detail['status'], detail['attempts']) == (2, 1, 200, 1)
    assert detail['latency_ms'] >= 0
    assert SECRET_TEXT not in json.dumps(row, default=str)
    assert 'delete data' not in json.dumps(row, default=str)
    assert '0.91' not in json.dumps(detail)


async def test_an_app_s_extension_decision_leaves_a_row_with_the_routed_checkpoints(client, acme, service):
    app = await acme.app()

    response = await client.post('/decisions/decide', json=DECIDE, headers=await acme.app_token(app))

    assert response.status_code == 200
    (row,) = _rows('decide')
    assert row['detail']['producer'] == 'app'
    assert row['detail']['checkpoints'] == ['english', 'multilingual']
    assert (row['detail']['questions'], row['detail']['contexts']) == (1, 3)
    assert SECRET_TEXT not in json.dumps(row, default=str)


async def test_a_refused_decision_is_recorded_with_its_status(client, acme, service, monkeypatch):
    monkeypatch.setattr(settings, 'decisions_url', 'http://down:8730')
    _, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 503
    (row,) = _rows('predict')
    assert (row['detail']['status'], row['detail']['attempts']) == (503, DecisionsRelay.ATTEMPTS)


async def test_health_and_a_switched_off_audit_leave_no_row(client, acme, service, monkeypatch):
    _, ada = await acme.person('ada@acme.com')

    await client.get('/decisions/health', headers=ada)
    monkeypatch.setattr(settings, 'decisions_audit', False)
    await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert [r for r in audit_rows() if '/decisions/' in r['route']] == []


async def test_an_unreachable_replica_after_a_busy_one_is_a_short_pause_again(monkeypatch):
    sleeps = Sleeps()
    replicas = Replicas(a=[busy('1'), httpx.ConnectError('refused'), httpx.Response(200, json=OK)])

    answer = await ask(replicas, 'http://a:8730', monkeypatch, sleeps)

    assert (answer.status, answer.attempts) == (200, 3)
    assert sleeps.waits == [1.0, DecisionsRelay.BACKOFF_S]


def test_a_blank_pool_url_falls_back_to_decisions_url(monkeypatch):
    monkeypatch.setattr(settings, 'decisions_url', 'http://shared:8730')
    monkeypatch.setattr(settings, 'decisions_guard_url', '   ')

    assert DecisionsTargets.for_route('predict') == ['http://shared:8730']
