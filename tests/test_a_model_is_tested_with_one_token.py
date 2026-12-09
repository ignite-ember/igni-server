"""A model is proven by one request for one output token, sent the way real traffic sends it.

Being listed is not being callable — a Bedrock account sees models it was
never granted, and Vertex AI and Azure list nothing — so each model row
has a test: the chat or Messages call each kind takes, addressed and signed
by the same classes the proxy uses, asking for one token. Its outcome says
where to look: ok, no such model, no access to it, bad credentials, nothing
answering, or the provider's own reason.
"""

from __future__ import annotations

import json

import httpx
import pytest

from app.services.ai.provider_models.enums import ModelTestOutcome
from app.services.ai.provider_models.model_tester import ModelTester
from app.services.ai.provider_models.schemas import ModelTestResult
from tests.cloud_fakes import AWS_KEYS, backend, FakeCloud, RoutedProvider
from tests.provider_listings import aws_error

pytestmark = pytest.mark.anyio

GPU = {'kind': 'openai', 'base_url': 'http://gpu.invalid:8000/v1'}
AZURE_KEY = {'kind': 'azure_openai', 'base_url': 'https://acme.openai.azure.com/openai/v1', 'api_key': 'azure-key'}
AZURE_TOKEN = {'kind': 'azure_openai', 'base_url': 'https://acme.openai.azure.com/openai/v1', 'auth': 'ambient'}
VERTEX = {'kind': 'vertex_openai', 'project': 'acme-ai', 'region': 'europe-west4'}
ANTHROPIC = {'kind': 'anthropic', 'api_key': 'sk-ant-api03-SECRETKEYMATERIAL'}
VERTEX_CLAUDE = {'kind': 'vertex_anthropic', 'project': 'acme-ai', 'region': 'us-east5'}
BEDROCK = {'kind': 'bedrock', 'region': 'eu-central-1', 'auth': 'ambient'}

COMPLETION = httpx.Response(
    200,
    json={
        'id': 'chatcmpl-1',
        'object': 'chat.completion',
        'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'Hello'}, 'finish_reason': 'length'}],
        'usage': {'prompt_tokens': 8, 'completion_tokens': 1, 'total_tokens': 9},
    },
)
MESSAGE = httpx.Response(
    200,
    json={
        'id': 'msg_01',
        'type': 'message',
        'role': 'assistant',
        'model': 'claude-opus-5-5',
        'content': [{'type': 'text', 'text': 'Hi'}],
        'stop_reason': 'max_tokens',
        'stop_sequence': None,
        'usage': {'input_tokens': 8, 'output_tokens': 1},
    },
)


async def _tested(
    provider: RoutedProvider, model: str, *, cloud: FakeCloud | None = None, **fields: object
) -> ModelTestResult:
    tester = ModelTester(credentials=(cloud or FakeCloud()).credentials(), client_factory=provider)
    return await tester.test(backend(**fields), model=model)


def _body(request: httpx.Request) -> dict:
    return json.loads(request.content)


class TestTheOpenAiWire:
    async def test_an_own_server_is_asked_for_one_token_with_its_key(self):
        provider = RoutedProvider({'/v1/chat/completions': COMPLETION})

        result = await _tested(provider, 'qwen3-32b', **GPU, api_key='sk-node')

        (sent,) = provider.sent
        assert (sent.method, str(sent.url)) == ('POST', 'http://gpu.invalid:8000/v1/chat/completions')
        assert _body(sent) == {'model': 'qwen3-32b', 'messages': [{'role': 'user', 'content': 'Hi'}], 'max_tokens': 1}
        assert sent.headers['authorization'] == 'Bearer sk-node'
        assert (result.model, result.outcome, result.status_code, result.message) == (
            'qwen3-32b',
            ModelTestOutcome.OK,
            200,
            None,
        )
        assert result.latency_ms is not None

    async def test_an_azure_deployment_is_called_by_its_name_with_the_resources_key(self):
        provider = RoutedProvider({'/openai/v1/chat/completions': COMPLETION})

        result = await _tested(provider, 'gpt-5-prod', **AZURE_KEY)

        (sent,) = provider.sent
        assert sent.headers['api-key'] == 'azure-key'
        assert 'authorization' not in sent.headers
        assert _body(sent)['model'] == 'gpt-5-prod'
        assert result.outcome is ModelTestOutcome.OK

    async def test_an_azure_deployment_on_the_servers_identity_carries_its_token(self):
        provider = RoutedProvider({'/openai/v1/chat/completions': COMPLETION})

        await _tested(provider, 'gpt-5-prod', **AZURE_TOKEN)

        assert provider.sent[0].headers['authorization'] == 'Bearer tok-1'

    async def test_vertex_is_called_on_its_openai_endpoint_naming_its_quota_project(self):
        path = '/v1/projects/acme-ai/locations/europe-west4/endpoints/openapi/chat/completions'
        provider = RoutedProvider({path: COMPLETION})

        result = await _tested(provider, 'google/gemini-2.5-pro', **VERTEX)

        (sent,) = provider.sent
        assert sent.url.host == 'europe-west4-aiplatform.googleapis.com'
        assert sent.headers['x-goog-user-project'] == 'acme-ai'
        assert _body(sent)['model'] == 'google/gemini-2.5-pro'
        assert result.outcome is ModelTestOutcome.OK

    async def test_the_id_is_sent_as_given_even_where_the_connection_maps_a_name(self):
        provider = RoutedProvider({'/openai/v1/chat/completions': COMPLETION})

        await _tested(provider, 'gpt', **AZURE_KEY, models=['gpt'], model_ids={'gpt': 'gpt-5-prod'})

        assert _body(provider.sent[0])['model'] == 'gpt'

    async def test_a_connections_output_ceiling_does_not_change_the_one_token(self):
        provider = RoutedProvider({'/v1/chat/completions': COMPLETION})

        await _tested(provider, 'm', **GPU, max_output_tokens=4096)

        assert _body(provider.sent[0])['max_tokens'] == 1

    async def test_a_reasoning_model_refusing_max_tokens_is_asked_again_with_max_completion_tokens(self):
        unsupported = httpx.Response(
            400,
            json={
                'error': {
                    'message': "Unsupported parameter: 'max_tokens' is not supported with this model. Use "
                    "'max_completion_tokens' instead.",
                    'type': 'invalid_request_error',
                    'param': 'max_tokens',
                    'code': 'unsupported_parameter',
                }
            },
        )
        provider = RoutedProvider({'/openai/v1/chat/completions': [unsupported, COMPLETION]})

        result = await _tested(provider, 'o4-mini', **AZURE_KEY)

        assert [_body(sent) for sent in provider.sent] == [
            {'model': 'o4-mini', 'messages': [{'role': 'user', 'content': 'Hi'}], 'max_tokens': 1},
            {'model': 'o4-mini', 'messages': [{'role': 'user', 'content': 'Hi'}], 'max_completion_tokens': 1},
        ]
        assert result.outcome is ModelTestOutcome.OK

    async def test_any_other_bad_request_is_not_asked_again(self):
        bad = httpx.Response(400, json={'error': {'message': 'messages: too short', 'type': 'invalid_request_error'}})
        provider = RoutedProvider({'/v1/chat/completions': bad})

        result = await _tested(provider, 'm', **GPU)

        assert len(provider.sent) == 1
        assert (result.outcome, result.status_code, result.message) == (
            ModelTestOutcome.OTHER,
            400,
            'messages: too short',
        )


class TestTheMessagesWire:
    async def test_anthropic_is_asked_for_one_token_with_its_key_and_version(self):
        provider = RoutedProvider({'/v1/messages': MESSAGE})

        result = await _tested(provider, 'claude-opus-5-5', **ANTHROPIC)

        (sent,) = provider.sent
        assert str(sent.url) == 'https://api.anthropic.com/v1/messages'
        assert (sent.headers['x-api-key'], sent.headers['anthropic-version']) == (
            'sk-ant-api03-SECRETKEYMATERIAL',
            '2023-06-01',
        )
        assert _body(sent) == {
            'model': 'claude-opus-5-5',
            'messages': [{'role': 'user', 'content': 'Hi'}],
            'max_tokens': 1,
        }
        assert result.outcome is ModelTestOutcome.OK

    async def test_claude_on_vertex_is_named_in_the_address_with_vertexs_version(self):
        path = '/v1/projects/acme-ai/locations/us-east5/publishers/anthropic/models/claude-opus-4-1@20250805:rawPredict'
        provider = RoutedProvider({path: MESSAGE})

        result = await _tested(provider, 'claude-opus-4-1@20250805', **VERTEX_CLAUDE)

        (sent,) = provider.sent
        assert sent.headers['authorization'] == 'Bearer tok-1'
        assert _body(sent) == {
            'messages': [{'role': 'user', 'content': 'Hi'}],
            'max_tokens': 1,
            'anthropic_version': 'vertex-2023-10-16',
        }
        assert result.outcome is ModelTestOutcome.OK

    async def test_claude_on_bedrock_is_invoked_by_its_profile_signed_with_sigv4(self):
        provider = RoutedProvider({'/model/eu.anthropic.claude-sonnet-4-5-20250929-v1:0/invoke': MESSAGE})

        result = await _tested(provider, 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0', **BEDROCK)

        (sent,) = provider.sent
        assert sent.url.host == 'bedrock-runtime.eu-central-1.amazonaws.com'
        # The id is one path segment, its colon encoded, as the signature covers it.
        assert sent.url.raw_path == b'/model/eu.anthropic.claude-sonnet-4-5-20250929-v1%3A0/invoke'
        assert sent.headers['authorization'].startswith(f'AWS4-HMAC-SHA256 Credential={AWS_KEYS.access_key_id}/')
        assert _body(sent) == {
            'messages': [{'role': 'user', 'content': 'Hi'}],
            'max_tokens': 1,
            'anthropic_version': 'bedrock-2023-05-31',
        }
        assert result.outcome is ModelTestOutcome.OK


def _anthropic_error(status: int, error_type: str, message: str) -> httpx.Response:
    return httpx.Response(status, json={'type': 'error', 'error': {'type': error_type, 'message': message}})


class TestWhatARefusalMeans:
    @pytest.mark.parametrize(
        ('answer', 'outcome', 'message'),
        [
            (
                _anthropic_error(404, 'not_found_error', 'model: claude-opus-9'),
                ModelTestOutcome.NOT_FOUND,
                'model: claude-opus-9',
            ),
            (
                _anthropic_error(403, 'permission_error', 'Your API key does not have permission to use this model.'),
                ModelTestOutcome.NO_ACCESS,
                'Your API key does not have permission to use this model.',
            ),
            (
                _anthropic_error(401, 'authentication_error', 'invalid x-api-key'),
                ModelTestOutcome.BAD_CREDENTIALS,
                'invalid x-api-key',
            ),
            (
                _anthropic_error(429, 'rate_limit_error', 'Number of requests has exceeded your rate limit.'),
                ModelTestOutcome.OTHER,
                'Number of requests has exceeded your rate limit.',
            ),
        ],
    )
    async def test_anthropics_errors(self, answer, outcome, message):
        result = await _tested(RoutedProvider({'/v1/messages': answer}), 'claude-opus-9', **ANTHROPIC)

        assert (result.outcome, result.status_code, result.message) == (outcome, answer.status_code, message)

    @pytest.mark.parametrize(
        ('answer', 'outcome'),
        [
            (
                aws_error(
                    403, 'AccessDeniedException', "You don't have access to the model with the specified model ID."
                ),
                ModelTestOutcome.NO_ACCESS,
            ),
            (
                aws_error(403, 'UnrecognizedClientException', 'The security token included in the request is invalid.'),
                ModelTestOutcome.BAD_CREDENTIALS,
            ),
            (
                aws_error(400, 'ValidationException', 'The provided model identifier is invalid.'),
                ModelTestOutcome.NOT_FOUND,
            ),
            (
                aws_error(404, 'ResourceNotFoundException', 'Model not found.'),
                ModelTestOutcome.NOT_FOUND,
            ),
            (
                aws_error(
                    400,
                    'ValidationException',
                    "Invocation of model ID anthropic.claude-sonnet-4-5-20250929-v1:0 with on-demand throughput isn't "
                    'supported. Retry your request with the ID or ARN of an inference profile that contains this '
                    'model.',
                ),
                ModelTestOutcome.OTHER,
            ),
        ],
    )
    async def test_bedrocks_errors(self, answer, outcome):
        provider = RoutedProvider({'/model/anthropic.claude-sonnet-4-5-20250929-v1:0/invoke': answer})

        result = await _tested(provider, 'anthropic.claude-sonnet-4-5-20250929-v1:0', **BEDROCK)

        assert result.outcome is outcome
        assert result.message == json.loads(answer.content)['message']

    async def test_an_azure_deployment_that_does_not_exist_is_not_found(self):
        missing = httpx.Response(
            404,
            json={
                'error': {
                    'code': 'DeploymentNotFound',
                    'message': 'The API deployment for this resource does not exist.',
                }
            },
        )

        result = await _tested(RoutedProvider({'/openai/v1/chat/completions': missing}), 'nope', **AZURE_KEY)

        assert (result.outcome, result.message) == (
            ModelTestOutcome.NOT_FOUND,
            'The API deployment for this resource does not exist.',
        )

    async def test_the_providers_message_loses_any_secret_or_address(self):
        leaky = httpx.Response(
            401, json={'error': {'message': 'Incorrect API key provided: sk-node-ABCDEFGHIJKLMNOP at http://10.0.0.5'}}
        )

        result = await _tested(
            RoutedProvider({'/v1/chat/completions': leaky}), 'm', **GPU, api_key='sk-node-ABCDEFGHIJKLMNOP'
        )

        assert result.message == 'Incorrect API key provided: [redacted] at [url]'

    async def test_a_body_that_is_not_an_error_body_is_no_message(self):
        result = await _tested(
            RoutedProvider({'/v1/chat/completions': httpx.Response(502, text='<html>Bad gateway</html>')}), 'm', **GPU
        )

        assert (result.outcome, result.status_code, result.message) == (ModelTestOutcome.OTHER, 502, None)


class TestCredentials:
    async def test_a_token_the_provider_refuses_is_renewed_once(self):
        provider = RoutedProvider(
            {'/openai/v1/chat/completions': [httpx.Response(401, json={'error': {'message': 'expired'}}), COMPLETION]}
        )

        result = await _tested(provider, 'gpt-5-prod', **AZURE_TOKEN)

        assert [sent.headers['authorization'] for sent in provider.sent] == ['Bearer tok-1', 'Bearer tok-2']
        assert result.outcome is ModelTestOutcome.OK

    async def test_a_static_key_refused_is_not_asked_again(self):
        provider = RoutedProvider({'/v1/messages': _anthropic_error(401, 'authentication_error', 'invalid x-api-key')})

        result = await _tested(provider, 'claude-opus-5-5', **ANTHROPIC)

        assert len(provider.sent) == 1
        assert result.outcome is ModelTestOutcome.BAD_CREDENTIALS

    async def test_no_credentials_from_the_cloud_is_bad_credentials_and_nothing_is_sent(self):
        provider = RoutedProvider({})

        result = await _tested(provider, 'claude-opus-5-5', cloud=FakeCloud(fail=True), **VERTEX_CLAUDE)

        assert result == ModelTestResult(
            model='claude-opus-5-5',
            outcome=ModelTestOutcome.BAD_CREDENTIALS,
            message="Could not get credentials with the server's own cloud identity",
        )
        assert provider.sent == []

    async def test_nothing_answering_is_unreachable(self):
        result = await _tested(RoutedProvider({}, unreachable=True), 'm', **GPU)

        assert result == ModelTestResult(
            model='m', outcome=ModelTestOutcome.UNREACHABLE, message='[Errno 61] Connection refused'
        )
