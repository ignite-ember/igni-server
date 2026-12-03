"""Cloud igni asks Laya through igni server: `/v1/decisions`, relayed to the service beside it.

A VM knows the server's address and holds a token for it, and nothing
else; Fleet cannot hand it a decisions URL. So the server relays a
producer's call to the decisions service its operator runs
(`DECISIONS_URL`, with `DECISIONS_SECRET`), and with none answers `503`
with `Retry-After`, which igni keeps until it is worth asking again.
"""

from __future__ import annotations

import json

import httpx
import pytest

from app.api.base_v1.endpoints.cloud import decisions as decisions_endpoints
from app.config import settings
from app.services.decisions.relay import DecisionsRelay
from tests.cloud_world import CloudOrg

pytestmark = pytest.mark.anyio

PREDICT = {
    'state': {'tool_call': 'ls'},
    'questions': [{'id': 'urgent', 'kind': 'noul', 'question': 'Is `text` urgent?'}],
    'model': 'typed-decisions',
}
ANSWER = {'result': {'answers': {'urgent': {'noul': 0.8}}, 'routing': {'model': 'typed-decisions'}}}


class Service:
    """The decisions service: records what it was sent and answers `answer`."""

    def __init__(self, answer: httpx.Response | None = None, *, fail: Exception | None = None) -> None:
        self.answer = answer or httpx.Response(200, json=ANSWER)
        self.fail = fail
        self.sent: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.sent.append(request)
        if self.fail is not None:
            raise self.fail
        return self.answer


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
def service(monkeypatch) -> Service:
    service = Service()
    monkeypatch.setattr(settings, 'decisions_url', 'http://decisions.internal:8730/')
    monkeypatch.setattr(settings, 'decisions_secret', 'server-secret')
    monkeypatch.setattr(
        decisions_endpoints, 'DecisionsRelay', lambda: DecisionsRelay(transport=httpx.MockTransport(service))
    )
    return service


async def test_a_person_s_call_reaches_the_service_with_the_servers_secret(client, acme, service):
    _, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 200
    assert response.json() == ANSWER
    (sent,) = service.sent
    assert str(sent.url) == 'http://decisions.internal:8730/v1/predict'
    assert sent.headers['authorization'] == 'Bearer server-secret'
    assert json.loads(sent.content) == PREDICT


async def test_an_app_s_vm_asks_too(client, acme, service):
    app = await acme.app()

    response = await client.post('/decisions/decide', json={'request': {}}, headers=await acme.app_token(app))

    assert response.status_code == 200
    assert str(service.sent[0].url) == 'http://decisions.internal:8730/v1/decide'


async def test_health_is_relayed(client, acme, service):
    service.answer = httpx.Response(200, json={'ok': True, 'loaded': False})
    _, ada = await acme.person('ada@acme.com')

    response = await client.get('/decisions/health', headers=ada)

    assert response.json() == {'ok': True, 'loaded': False}
    assert service.sent[0].method == 'GET'


async def test_signed_out_is_refused_and_nothing_is_relayed(client, service):
    response = await client.post('/decisions/predict', json=PREDICT)

    assert response.status_code == 401
    assert service.sent == []


async def test_with_no_service_it_says_so_and_how_long_to_wait(client, acme, monkeypatch):
    monkeypatch.setattr(settings, 'decisions_url', '')
    _, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 503
    assert response.headers['retry-after'] == '300'
    assert response.json() == {'error': 'unavailable', 'detail': 'igni server runs no decisions service'}


async def test_a_model_that_will_not_load_keeps_the_services_own_wait(client, acme, service):
    service.answer = httpx.Response(
        503, json={'error': 'unavailable', 'detail': 'could not be loaded'}, headers={'retry-after': '300'}
    )
    _, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 503
    assert response.headers['retry-after'] == '300'
    assert response.json()['detail'] == 'could not be loaded'


async def test_an_unreachable_service_is_a_short_wait(client, acme, service):
    service.fail = httpx.ConnectError('refused')
    _, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 503
    assert response.headers['retry-after'] == '30'
    assert 'could not reach' in response.json()['detail']


async def test_a_refused_server_secret_is_not_passed_off_as_the_callers(client, acme, service):
    service.answer = httpx.Response(401, json={'error': 'unauthorized', 'detail': 'the decisions secret is required'})
    _, ada = await acme.person('ada@acme.com')

    response = await client.post('/decisions/predict', json=PREDICT, headers=ada)

    assert response.status_code == 503
    assert 'secret was refused' in response.json()['detail']
