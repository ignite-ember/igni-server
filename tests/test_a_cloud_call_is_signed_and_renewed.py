"""A call to a cloud backend is signed with its credential, which is renewed once when refused.

`ProviderCalls` decides each call's address, headers and body: a static
key goes in the header its kind reads, a method the server signs for gets
the token its settings and secret obtain, and the model is sent under the
provider's own name. A provider that refuses the token (401, 403) gets one
renewed token on the same backend before the refusal counts; a static key
is never asked again. A cloud backend's health is whether the server can
get its token — the provider itself is not called. No cloud is reached.
"""

from __future__ import annotations

import uuid

import httpx
import pytest

from app.services.ai.chat.upstream_client import UpstreamChatClient
from app.services.ai.health import NodeHealthProbe
from app.services.ai.provider_models.model_listers import ModelListers
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.calls import ProviderCalls, UpstreamCall
from app.services.ai.providers.kinds import BackendKind
from app.services.ai.schemas import HealthState, NodeHealth
from app.services.ai.upstream import UpstreamCredentialsUnavailable, UpstreamError
from tests.chat_proxy import drain, request
from tests.cloud_fakes import (
    AZURE,
    backend,
    FakeCloud,
    lease_of,
    RoutedProvider,
    ScriptedProvider,
    SERVICE_ACCOUNT,
    VERTEX,
)
from tests.provider_listings import anthropic_page, aws_error, OPUS, PROFILES_PATH


class TestTheCallIsAddressedAndSigned:
    async def test_an_openai_backend_is_called_exactly_as_before(self):
        call = await ProviderCalls(FakeCloud().credentials()).prepare(
            lease_of(auth=AuthMethod.API_KEY, api_key='sk'), body={'model': 'public', 'x': 1}
        )
        assert call == UpstreamCall(
            url='http://node.invalid/v1/chat/completions',
            headers={'Content-Type': 'application/json', 'Authorization': 'Bearer sk'},
            body={'model': 'public', 'x': 1},
        )

    async def test_the_provider_is_sent_its_own_name_for_the_model(self):
        lease = lease_of(model_ids={'public': 'my-azure-deployment'})
        call = await ProviderCalls(FakeCloud().credentials()).prepare(lease, body={'model': 'public'})
        assert call.body == {'model': 'my-azure-deployment'}

    async def test_an_azure_resource_key_goes_in_azures_own_header_and_no_token_is_fetched(self):
        cloud = FakeCloud()
        lease = lease_of(BackendKind.AZURE_OPENAI, AuthMethod.API_KEY, api_key='az-key')
        call = await ProviderCalls(cloud.credentials()).prepare(lease, body={})
        assert call.headers == {'Content-Type': 'application/json', 'api-key': 'az-key'}
        assert cloud.fetches == []

    @pytest.mark.parametrize(
        ('kind', 'auth', 'settings', 'secret'),
        [
            (BackendKind.AZURE_OPENAI, AuthMethod.AMBIENT, {}, None),
            (BackendKind.AZURE_OPENAI, AuthMethod.MANAGED_IDENTITY, {'client_id': 'c'}, None),
            (BackendKind.AZURE_OPENAI, AuthMethod.CLIENT_SECRET, {'tenant_id': 't', 'client_id': 'c'}, 'shh'),
            (BackendKind.VERTEX_OPENAI, AuthMethod.AMBIENT, {}, None),
            (BackendKind.VERTEX_OPENAI, AuthMethod.IMPERSONATE, {'service_account': 'sa@p.iam'}, None),
            (BackendKind.VERTEX_OPENAI, AuthMethod.SERVICE_ACCOUNT_KEY, {}, SERVICE_ACCOUNT),
        ],
    )
    async def test_a_token_method_is_signed_with_what_its_settings_and_secret_obtain(
        self, kind, auth, settings, secret
    ):
        cloud = FakeCloud()
        lease = lease_of(kind, auth, auth_settings=settings, credential=secret)
        call = await ProviderCalls(cloud.credentials()).prepare(lease, body={})
        assert call.headers == {'Content-Type': 'application/json', 'Authorization': 'Bearer tok-1'}
        assert cloud.fetches == [(kind, auth, settings, secret)]

    async def test_no_token_is_a_503_naming_no_secret(self):
        lease = lease_of(BackendKind.VERTEX_OPENAI, AuthMethod.SERVICE_ACCOUNT_KEY, credential=SERVICE_ACCOUNT)
        with pytest.raises(UpstreamCredentialsUnavailable) as raised:
            await ProviderCalls(FakeCloud(fail=True).credentials()).prepare(lease, body={})
        assert (raised.value.answer_status, raised.value.worth_another_node) == (503, True)
        assert raised.value.sentence == 'The server could not obtain credentials for the model provider.'
        assert str(raised.value) == 'No credentials for the vertex_openai backend'


_COMPLETION = httpx.Response(200, json={'id': 'x', 'choices': [], 'usage': {}})
_STREAM = httpx.Response(200, text='data: {"choices": []}\n\ndata: [DONE]\n\n')


_VERTEX_LEASE = lease_of(BackendKind.VERTEX_OPENAI, AuthMethod.AMBIENT)
_AZURE_LEASE = lease_of(BackendKind.AZURE_OPENAI, AuthMethod.MANAGED_IDENTITY, auth_settings={'client_id': 'c'})


class TestARefusedTokenIsRenewedOnce:
    @pytest.mark.parametrize('status', [401, 403])
    async def test_a_completion_is_retried_once_with_a_new_token(self, status):
        provider = ScriptedProvider.refusing(1, _COMPLETION, status=status)
        client = UpstreamChatClient(credentials=FakeCloud().credentials(), client_factory=provider)

        completion = await client.complete(lease=_VERTEX_LEASE, request=request())

        assert provider.authorizations() == ['Bearer tok-1', 'Bearer tok-2']
        assert completion.id == 'x'

    async def test_a_second_refusal_counts_as_the_refusal_it_is(self):
        provider = ScriptedProvider.refusing(2, _COMPLETION)
        client = UpstreamChatClient(credentials=FakeCloud().credentials(), client_factory=provider)

        with pytest.raises(UpstreamError) as raised:
            await client.complete(lease=_VERTEX_LEASE, request=request())

        assert raised.value.status_code == 401
        assert provider.authorizations() == ['Bearer tok-1', 'Bearer tok-2']

    async def test_a_static_key_refused_is_not_asked_again(self):
        provider = ScriptedProvider.refusing(1, _COMPLETION)
        client = UpstreamChatClient(credentials=FakeCloud().credentials(), client_factory=provider)

        with pytest.raises(UpstreamError) as raised:
            await client.complete(lease=lease_of(auth=AuthMethod.API_KEY, api_key='sk'), request=request())

        assert raised.value.status_code == 401
        assert provider.authorizations() == ['Bearer sk']

    async def test_a_stream_is_retried_once_with_a_new_token(self):
        provider = ScriptedProvider.refusing(1, _STREAM)
        client = UpstreamChatClient(credentials=FakeCloud().credentials(), client_factory=provider)

        lines = await drain(client.stream(lease=_AZURE_LEASE, request=request(stream=True)))

        assert provider.authorizations() == ['Bearer tok-1', 'Bearer tok-2']
        assert [line.frame for line in lines] == ['data: {"choices": []}\n\n', 'data: [DONE]\n\n']

    async def test_a_stream_refused_twice_raises_the_401(self):
        provider = ScriptedProvider.refusing(2, _STREAM)
        client = UpstreamChatClient(credentials=FakeCloud().credentials(), client_factory=provider)

        with pytest.raises(UpstreamError) as raised:
            await drain(client.stream(lease=_AZURE_LEASE, request=request(stream=True)))

        assert raised.value.status_code == 401
        assert provider.authorizations() == ['Bearer tok-1', 'Bearer tok-2']


_ANTHROPIC = {'kind': 'anthropic', 'api_key': 'sk-ant-key'}
_BEDROCK = {'kind': 'bedrock', 'region': 'eu-central-1', 'auth': 'ambient'}


async def _probed(provider: RoutedProvider, fields: dict) -> NodeHealth:
    """The health of a fresh backend with *fields*, its provider behind *provider*."""
    credentials = FakeCloud().credentials()
    probed = backend(**_unique(fields))
    probe = NodeHealthProbe(
        credentials=credentials, listers=ModelListers(credentials=credentials, client_factory=provider)
    )
    return (await probe.check_all([probed]))[probed.id]


def _unique(fields: dict) -> dict:
    """*fields* with an id no other test's cached health shares."""
    return {**fields, 'id': f'cloud-{uuid.uuid4().hex[:8]}'}


class TestACloudBackendsHealthIsItsProviderOrItsToken:
    async def test_a_token_obtained_is_healthy_and_the_provider_is_not_called(self):
        cloud = FakeCloud()
        probed = backend(**_unique(VERTEX))

        health = await NodeHealthProbe(credentials=cloud.credentials()).check_all([probed])

        assert health[probed.id].state is HealthState.HEALTHY
        assert health[probed.id].detail == 'The server holds credentials for this provider'
        assert len(cloud.fetches) == 1

    @pytest.mark.parametrize(
        ('fields', 'detail'),
        [
            ({}, "Could not get credentials with the server's own cloud identity"),
            ({'credential': SERVICE_ACCOUNT}, 'Could not get credentials with the stored service-account key'),
            (
                {'auth': 'impersonate', 'auth_settings': {'service_account': 'sa@p.iam'}},
                'Could not get credentials with the impersonated service account',
            ),
        ],
    )
    async def test_no_token_is_degraded_and_names_the_method(self, fields, detail):
        probed = backend(**_unique({**VERTEX, **fields}))

        health = await NodeHealthProbe(credentials=FakeCloud(fail=True).credentials()).check_all([probed])

        assert health[probed.id] == NodeHealth(state=HealthState.DEGRADED, detail=detail)

    @pytest.mark.parametrize(
        ('fields', 'detail'),
        [
            ({'auth': 'ambient'}, "Could not get credentials with the server's own cloud identity"),
            (
                {'auth': 'assume_role', 'auth_settings': {'role_arn': 'arn:aws:iam::1:role/r'}},
                'Could not get credentials with the assumed IAM role',
            ),
        ],
    )
    async def test_bedrock_on_a_role_is_healthy_when_bedrock_answers_and_degraded_without_keys(self, fields, detail):
        # Two backends, as the probe caches each one's verdict by its id.
        working, refused = (backend(**_unique({'kind': 'bedrock', 'region': 'eu-central-1', **fields})) for _ in '12')
        bedrock = ScriptedProvider(httpx.Response(200, json={'inferenceProfileSummaries': []}))
        keys, no_keys = FakeCloud().credentials(), FakeCloud(fail=True).credentials()

        healthy = await NodeHealthProbe(
            credentials=keys, listers=ModelListers(credentials=keys, client_factory=bedrock)
        ).check_all([working])
        failing = await NodeHealthProbe(
            credentials=no_keys, listers=ModelListers(credentials=no_keys, client_factory=bedrock)
        ).check_all([refused])

        assert healthy[working.id].state is HealthState.HEALTHY
        assert healthy[working.id].detail == 'The provider answered with these credentials'
        assert [str(sent.url) for sent in bedrock.sent] == [
            'https://bedrock.eu-central-1.amazonaws.com/inference-profiles?maxResults=1'
        ]
        assert failing[refused.id] == NodeHealth(state=HealthState.DEGRADED, detail=detail)

    async def test_anthropic_is_healthy_when_one_model_page_answers_with_its_key(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS, has_more=True))})

        health = await _probed(provider, _ANTHROPIC)

        assert (health.state, health.detail) == (HealthState.HEALTHY, 'The provider answered with these credentials')
        assert health.latency_ms is not None
        assert [str(sent.url) for sent in provider.sent] == ['https://api.anthropic.com/v1/models?limit=1']

    async def test_anthropic_refusing_the_key_is_degraded_with_its_reason(self):
        refused = httpx.Response(
            401, json={'type': 'error', 'error': {'type': 'authentication_error', 'message': 'invalid x-api-key'}}
        )

        health = await _probed(RoutedProvider({'/v1/models': refused}), _ANTHROPIC)

        assert (health.state, health.detail) == (
            HealthState.DEGRADED,
            'The provider refused the credentials (401): invalid x-api-key',
        )

    async def test_a_provider_that_does_not_answer_is_unreachable(self):
        health = await _probed(RoutedProvider({}, unreachable=True), _ANTHROPIC)

        assert health == NodeHealth(state=HealthState.UNREACHABLE, detail='[Errno 61] Connection refused')

    async def test_a_provider_answering_with_an_error_is_degraded(self):
        overloaded = httpx.Response(
            529, json={'type': 'error', 'error': {'type': 'overloaded_error', 'message': 'Overloaded'}}
        )

        health = await _probed(RoutedProvider({'/v1/models': overloaded}), _ANTHROPIC)

        assert (health.state, health.detail) == (HealthState.DEGRADED, 'The provider answered 529: Overloaded')

    async def test_a_gateway_without_the_listing_is_healthy_for_answering(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(404, text='no such route')})

        health = await _probed(provider, {**_ANTHROPIC, 'base_url': 'https://gateway.acme.example'})

        assert (health.state, health.detail) == (
            HealthState.HEALTHY,
            'The provider answered; it does not list models here',
        )

    async def test_bedrock_keys_that_may_not_list_are_healthy_for_being_accepted(self):
        denied = aws_error(403, 'AccessDeniedException', 'not authorized to perform bedrock:ListInferenceProfiles')

        health = await _probed(RoutedProvider({PROFILES_PATH: denied}), _BEDROCK)

        assert (health.state, health.detail) == (
            HealthState.HEALTHY,
            'The provider answered; it does not list models here',
        )

    async def test_bedrock_refusing_the_keys_is_degraded(self):
        refused = aws_error(
            403, 'UnrecognizedClientException', 'The security token included in the request is invalid.'
        )

        health = await _probed(RoutedProvider({PROFILES_PATH: refused}), _BEDROCK)

        assert (health.state, health.detail) == (
            HealthState.DEGRADED,
            'AWS refused the credentials: The security token included in the request is invalid.',
        )

    async def test_a_private_bedrock_endpoint_is_probed_by_its_keys_alone(self):
        provider = RoutedProvider({})

        health = await _probed(
            provider, {**_BEDROCK, 'base_url': 'https://vpce-1.bedrock-runtime.eu-central-1.vpce.amazonaws.com'}
        )

        assert (health.state, health.detail) == (HealthState.HEALTHY, 'The server holds credentials for this provider')
        assert provider.sent == []

    async def test_a_cloud_that_does_not_list_is_never_called(self):
        provider = RoutedProvider({})

        health = await _probed(provider, VERTEX)

        assert health.detail == 'The server holds credentials for this provider'
        assert provider.sent == []

    async def test_a_resource_key_is_not_probed_for_a_token(self):
        cloud = FakeCloud()
        probed = backend(**_unique({**AZURE, 'api_key': 'k'}))

        health = await NodeHealthProbe(credentials=cloud.credentials()).check_all([probed])

        assert health[probed.id] == NodeHealth(
            state=HealthState.HEALTHY, detail='Uses a stored key; checked on its first request'
        )
        assert cloud.fetches == []

    async def test_a_cloud_backend_is_not_scraped_for_vllm_metrics(self, monkeypatch):
        scraped: list[str] = []

        async def fetch(*, base_url, api_key, timeout):
            scraped.append(base_url)
            raise RuntimeError('not reached in this test')

        monkeypatch.setattr('app.services.ai.metrics.fetch', fetch)
        gpu = backend(id='gpu', base_url='http://gpu.invalid/v1')

        await NodeHealthProbe(credentials=FakeCloud().credentials()).metrics_for([gpu, backend(**VERTEX)])

        assert scraped == ['http://gpu.invalid/v1']
