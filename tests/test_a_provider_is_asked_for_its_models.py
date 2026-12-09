"""Each kind's provider is asked for its models the way its own docs say, and nothing is listed from memory.

An own server answers ``GET {base}/models``; Anthropic's API ``GET
/v1/models`` page by page; Bedrock its inference profiles and foundation
models, kept to the Claude models its Anthropic-wire invoke can call.
Vertex AI and Azure are not listed: only their credentials are tried. A
refusal reads as what it is — refused credentials, a provider that may not
list, an error — and never as "no models".
"""

from __future__ import annotations

import datetime
from urllib.parse import quote, unquote

from botocore.auth import SigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.credentials import Credentials
import httpx
import pytest

from app.services.ai.provider_models.enums import CredentialCheck, ListingState
from app.services.ai.provider_models.model_listers import ModelListers
from app.services.ai.provider_models.schemas import ConnectionCheck, ListedModel
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.cloud_fakes import AWS_KEYS, backend, FakeCloud, RoutedProvider, SERVICE_ACCOUNT
from tests.provider_listings import (
    anthropic_page,
    aws_error,
    foundation_page,
    FOUNDATION_PATH,
    HAIKU,
    HAIKU_3,
    LLAMA_PROFILE,
    OPUS,
    profiles_page,
    PROFILES_PATH,
    RETIRED_PROFILE,
    SONNET,
    SONNET_FOUNDATION,
    SONNET_PROFILE,
    TEAM_PROFILE,
    TITAN,
)

pytestmark = pytest.mark.anyio

GPU = {'kind': 'openai', 'base_url': 'http://gpu.invalid:8000/v1'}
ANTHROPIC = {'kind': 'anthropic', 'api_key': 'sk-ant-api03-SECRETKEYMATERIAL'}
BEDROCK = {
    'kind': 'bedrock',
    'region': 'eu-central-1',
    'auth': 'assume_role',
    'auth_settings': {'role_arn': 'arn:aws:iam::123456789012:role/igni'},
}


async def _asked(
    provider: RoutedProvider, *, cloud: FakeCloud | None = None, brief: bool = False, **fields
) -> ConnectionCheck:
    listers = ModelListers(credentials=(cloud or FakeCloud()).credentials(), client_factory=provider)
    return await listers.ask(backend(**fields), brief=brief)


class TestAnOwnServer:
    async def test_it_lists_what_its_models_endpoint_says_with_the_limits_each_reports(self):
        provider = RoutedProvider(
            {
                '/v1/models': httpx.Response(
                    200,
                    json={
                        'object': 'list',
                        'data': [
                            {'id': 'qwen3-32b', 'object': 'model', 'max_model_len': 131072},
                            {'id': 'sql-lora', 'object': 'model'},
                        ],
                    },
                )
            }
        )

        listed = await _asked(provider, **GPU, api_key='sk-node')

        assert (listed.listing, listed.credentials, listed.reachable) == (
            ListingState.LISTED,
            CredentialCheck.ACCEPTED,
            True,
        )
        assert listed.models == [ListedModel(id='qwen3-32b'), ListedModel(id='sql-lora')]
        assert [found.model_dump() for found in listed.detected] == [
            {'model': 'qwen3-32b', 'max_output_tokens': None, 'context_length': 131072}
        ]
        assert provider.sent[0].headers['authorization'] == 'Bearer sk-node'
        assert listed.latency_ms is not None

    async def test_without_a_key_nothing_is_said_of_credentials(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(200, json={'data': [{'id': 'm', 'max_model_len': 8}]})})

        listed = await _asked(provider, **GPU)

        assert listed.credentials is CredentialCheck.NOT_CHECKED
        assert 'authorization' not in provider.sent[0].headers

    async def test_a_listing_with_no_limits_asks_lm_studios_own(self):
        provider = RoutedProvider(
            {
                '/v1/models': httpx.Response(200, json={'data': [{'id': 'qwen'}]}),
                '/api/v0/models': httpx.Response(200, json={'data': [{'id': 'qwen', 'max_context_length': 32768}]}),
            }
        )

        listed = await _asked(provider, **GPU)

        assert [found.model_dump() for found in listed.detected] == [
            {'model': 'qwen', 'max_output_tokens': None, 'context_length': 32768}
        ]

    async def test_a_brief_listing_does_not(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(200, json={'data': [{'id': 'qwen'}]})})

        listed = await _asked(provider, brief=True, **GPU)

        assert listed.listing is ListingState.LISTED
        assert [request.url.path for request in provider.sent] == ['/v1/models']

    async def test_a_refused_key_is_refused_credentials_with_the_servers_reason(self):
        provider = RoutedProvider(
            {'/v1/models': httpx.Response(401, json={'error': {'message': 'Invalid key sk-node-1234567890'}})}
        )

        listed = await _asked(provider, **GPU, api_key='sk-node-1234567890')

        assert listed.model_dump(exclude={'latency_ms'}) == {
            'listing': ListingState.FAILED,
            'credentials': CredentialCheck.REFUSED,
            'reachable': True,
            'models': [],
            'detected': [],
            'detail': 'The provider refused the credentials (401): Invalid key [redacted]',
        }

    async def test_a_server_without_a_listing_is_not_listable_rather_than_empty(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(404, text='Not Found')})

        listed = await _asked(provider, **GPU)

        assert (listed.listing, listed.reachable, listed.detail) == (
            ListingState.NOT_LISTABLE,
            True,
            'This address does not list its models (404): add each model by its id and test it',
        )

    async def test_a_server_error_is_a_failed_listing(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(503, json={'error': {'message': 'loading'}})})

        listed = await _asked(provider, **GPU)

        assert (listed.listing, listed.credentials, listed.detail) == (
            ListingState.FAILED,
            CredentialCheck.NOT_CHECKED,
            'The provider answered 503: loading',
        )

    @pytest.mark.parametrize('answer', [httpx.Response(200, text='<html>'), httpx.Response(200, json={'ok': True})])
    async def test_an_answer_that_is_not_a_model_list_says_so(self, answer):
        listed = await _asked(RoutedProvider({'/v1/models': answer}), **GPU)

        assert (listed.listing, listed.detail) == (ListingState.FAILED, 'Answered, but not with a model list')

    async def test_nothing_answering_is_unreachable(self):
        listed = await _asked(RoutedProvider({}, unreachable=True), **GPU)

        assert (listed.listing, listed.reachable, listed.detail) == (
            ListingState.FAILED,
            False,
            '[Errno 61] Connection refused',
        )


class TestAnthropicsApi:
    async def test_it_asks_with_the_key_and_version_and_keeps_names_and_limits(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS, SONNET, HAIKU))})

        listed = await _asked(provider, **ANTHROPIC)

        (sent,) = provider.sent
        assert str(sent.url) == 'https://api.anthropic.com/v1/models?limit=1000'
        assert (sent.headers['x-api-key'], sent.headers['anthropic-version']) == (
            'sk-ant-api03-SECRETKEYMATERIAL',
            '2023-06-01',
        )
        assert (listed.listing, listed.credentials) == (ListingState.LISTED, CredentialCheck.ACCEPTED)
        assert listed.models == [
            ListedModel(id='claude-opus-5-5', display_name='Claude Opus 5.5'),
            ListedModel(id='claude-sonnet-4-5-20250929', display_name='Claude Sonnet 4.5'),
            ListedModel(id='claude-haiku-4-5-20251001', display_name='Claude Haiku 4.5'),
        ]
        assert [found.model_dump() for found in listed.detected] == [
            {'model': 'claude-opus-5-5', 'max_output_tokens': 128_000, 'context_length': 1_000_000},
            {'model': 'claude-sonnet-4-5-20250929', 'max_output_tokens': 64_000, 'context_length': 200_000},
        ]

    async def test_it_follows_the_pages_from_each_last_id(self):
        provider = RoutedProvider(
            {
                '/v1/models': [
                    httpx.Response(200, json=anthropic_page(OPUS, has_more=True)),
                    httpx.Response(200, json=anthropic_page(SONNET, has_more=True)),
                    httpx.Response(200, json=anthropic_page(HAIKU)),
                ]
            }
        )

        listed = await _asked(provider, **ANTHROPIC)

        assert [str(sent.url.query, 'ascii') for sent in provider.sent] == [
            'limit=1000',
            'limit=1000&after_id=claude-opus-5-5',
            'limit=1000&after_id=claude-sonnet-4-5-20250929',
        ]
        assert listed.ids == ['claude-opus-5-5', 'claude-sonnet-4-5-20250929', 'claude-haiku-4-5-20251001']

    async def test_a_listing_that_never_ends_stops_after_ten_pages(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS, has_more=True))})

        await _asked(provider, **ANTHROPIC)

        assert len(provider.sent) == 10

    async def test_a_brief_listing_asks_for_one_model_on_one_page(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(200, json=anthropic_page(OPUS, has_more=True))})

        await _asked(provider, brief=True, **ANTHROPIC)

        assert [str(sent.url.query, 'ascii') for sent in provider.sent] == ['limit=1']

    async def test_a_gateway_is_asked_at_its_own_address(self):
        provider = RoutedProvider({'/llm/v1/models': httpx.Response(200, json=anthropic_page(OPUS))})

        listed = await _asked(provider, **ANTHROPIC, base_url='https://gateway.acme.example/llm')

        assert listed.ids == ['claude-opus-5-5']

    async def test_a_gateway_without_the_listing_is_not_listable(self):
        provider = RoutedProvider({'/v1/models': httpx.Response(404, json={'detail': 'Not Found'})})

        listed = await _asked(provider, **ANTHROPIC, base_url='https://gateway.acme.example')

        assert (listed.listing, listed.credentials) == (ListingState.NOT_LISTABLE, CredentialCheck.NOT_CHECKED)

    async def test_a_refused_key_says_anthropics_reason(self):
        provider = RoutedProvider(
            {
                '/v1/models': httpx.Response(
                    401,
                    json={
                        'type': 'error',
                        'error': {'type': 'authentication_error', 'message': 'invalid x-api-key'},
                        'request_id': 'req_011CSHoEeqs5C35K2UUqR7Fy',
                    },
                )
            }
        )

        listed = await _asked(provider, **ANTHROPIC)

        assert (listed.listing, listed.credentials, listed.detail) == (
            ListingState.FAILED,
            CredentialCheck.REFUSED,
            'The provider refused the credentials (401): invalid x-api-key',
        )


class TestBedrock:
    async def test_it_signs_both_listings_for_its_region_with_the_backends_keys(self):
        provider = RoutedProvider({PROFILES_PATH: profiles_page(), FOUNDATION_PATH: foundation_page()})
        cloud = FakeCloud()

        await _asked(provider, cloud=cloud, **BEDROCK)

        by_path = {request.url.path: request for request in provider.sent}
        assert (
            str(by_path[PROFILES_PATH].url)
            == 'https://bedrock.eu-central-1.amazonaws.com/inference-profiles?maxResults=1000'
        )
        assert str(by_path[FOUNDATION_PATH].url) == (
            'https://bedrock.eu-central-1.amazonaws.com/foundation-models?byOutputModality=TEXT&byProvider=Anthropic'
        )
        for request in by_path.values():
            assert request.method == 'GET'
            assert request.headers['authorization'].startswith(f'AWS4-HMAC-SHA256 Credential={AWS_KEYS.access_key_id}/')
            assert '/eu-central-1/bedrock/aws4_request' in request.headers['authorization']
            assert request.headers['x-amz-security-token'] == AWS_KEYS.session_token
        assert cloud.fetches == [
            (BackendKind.BEDROCK, AuthMethod.ASSUME_ROLE, {'role_arn': 'arn:aws:iam::123456789012:role/igni'}, None)
        ]

    async def test_it_lists_the_claude_profiles_then_the_claude_models_called_by_id(self):
        provider = RoutedProvider(
            {
                PROFILES_PATH: profiles_page(SONNET_PROFILE, LLAMA_PROFILE, TEAM_PROFILE, RETIRED_PROFILE),
                FOUNDATION_PATH: foundation_page(HAIKU_3, SONNET_FOUNDATION, TITAN),
            }
        )

        listed = await _asked(provider, **BEDROCK)

        assert (listed.listing, listed.credentials, listed.reachable) == (
            ListingState.LISTED,
            CredentialCheck.ACCEPTED,
            True,
        )
        assert listed.models == [
            ListedModel(id='eu.anthropic.claude-sonnet-4-5-20250929-v1:0', display_name='EU Claude Sonnet 4.5'),
            ListedModel(
                id='arn:aws:bedrock:eu-central-1:123456789012:application-inference-profile/a1b2c3d4e5f6',
                display_name='Team Claude',
            ),
            ListedModel(id='anthropic.claude-3-haiku-20240307-v1:0', display_name='Claude 3 Haiku'),
        ]
        assert listed.detected == []

    async def test_it_follows_the_profiles_next_token_encoded_as_it_was_signed(self):
        provider = RoutedProvider(
            {
                PROFILES_PATH: [profiles_page(SONNET_PROFILE, next_token='abc/def+=='), profiles_page(TEAM_PROFILE)],
                FOUNDATION_PATH: foundation_page(),
            }
        )

        listed = await _asked(provider, **BEDROCK)

        assert [str(request.url.query, 'ascii') for request in provider.to(PROFILES_PATH)] == [
            'maxResults=1000',
            'maxResults=1000&nextToken=abc%2Fdef%2B%3D%3D',
        ]
        assert len(listed.models) == 2

    @pytest.mark.parametrize('token', ['abc/def+==', 'eyJ2IjoxfQ== a~b', 'x%y&z=1'])
    async def test_a_next_token_is_signed_exactly_as_aws_canonicalises_the_query_it_receives(self, monkeypatch, token):
        provider = RoutedProvider(
            {PROFILES_PATH: [profiles_page(next_token=token), profiles_page()], FOUNDATION_PATH: foundation_page()}
        )

        await _asked(provider, **BEDROCK)

        sent = provider.to(PROFILES_PATH)[1]
        raw_query = str(sent.url.query, 'ascii')
        received = [tuple(unquote(part) for part in pair.split('=', 1)) for pair in raw_query.split('&')]
        assert dict(received) == {'maxResults': '1000', 'nextToken': token}
        # AWS's canonical query: each name and value URI-encoded (RFC 3986, unreserved left as is), sorted by name.
        # https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html
        canonical = '&'.join(f'{quote(k, safe="-_.~")}={quote(v, safe="-_.~")}' for k, v in sorted(received))
        auth = SigV4Auth(
            Credentials(AWS_KEYS.access_key_id, AWS_KEYS.secret_access_key, AWS_KEYS.session_token),
            'bedrock',
            'eu-central-1',
        )
        assert auth.canonical_query_string(AWSRequest(method='GET', url=str(sent.url))) == canonical
        # botocore, signing that canonical address at the moment the request was signed, gives the same signature.
        signed_at = datetime.datetime.strptime(sent.headers['x-amz-date'], '%Y%m%dT%H%M%SZ')
        monkeypatch.setattr('botocore.auth.get_current_datetime', lambda: signed_at)
        expected = AWSRequest(
            method='GET',
            url=f'https://bedrock.eu-central-1.amazonaws.com{PROFILES_PATH}?{canonical}',
            headers={'accept': 'application/json'},
            data=b'',
        )
        auth.add_auth(expected)
        assert sent.headers['authorization'] == expected.headers['Authorization']

    async def test_keys_that_may_list_neither_are_good_keys_and_the_models_are_typed(self):
        denied = aws_error(403, 'AccessDeniedException', 'User is not authorized to perform: bedrock:List...')
        provider = RoutedProvider({PROFILES_PATH: denied, FOUNDATION_PATH: denied})

        listed = await _asked(provider, **BEDROCK)

        assert listed.model_dump(exclude={'latency_ms'}) == {
            'listing': ListingState.NOT_LISTABLE,
            'credentials': CredentialCheck.ACCEPTED,
            'reachable': True,
            'models': [],
            'detected': [],
            'detail': (
                "These credentials may not list Bedrock's models (bedrock:ListInferenceProfiles, "
                'bedrock:ListFoundationModels): add each model by its id and test it'
            ),
        }

    async def test_keys_that_may_list_one_list_what_it_says(self):
        denied = aws_error(403, 'AccessDeniedException', 'not authorized')
        provider = RoutedProvider({PROFILES_PATH: denied, FOUNDATION_PATH: foundation_page(HAIKU_3)})

        listed = await _asked(provider, **BEDROCK)

        assert (listed.listing, listed.ids) == (ListingState.LISTED, ['anthropic.claude-3-haiku-20240307-v1:0'])

    @pytest.mark.parametrize(
        'error_type', ['UnrecognizedClientException', 'InvalidSignatureException', 'ExpiredTokenException']
    )
    async def test_keys_aws_does_not_know_are_refused(self, error_type):
        refused = aws_error(403, error_type, 'The security token included in the request is invalid.')
        provider = RoutedProvider({PROFILES_PATH: refused, FOUNDATION_PATH: foundation_page(HAIKU_3)})

        listed = await _asked(provider, **BEDROCK)

        assert (listed.listing, listed.credentials, listed.detail) == (
            ListingState.FAILED,
            CredentialCheck.REFUSED,
            'AWS refused the credentials: The security token included in the request is invalid.',
        )

    async def test_an_error_type_in_the_body_is_read_too(self):
        refused = httpx.Response(
            403, json={'__type': 'com.amazon.coral.service#UnrecognizedClientException', 'message': 'bad'}
        )
        provider = RoutedProvider({PROFILES_PATH: refused, FOUNDATION_PATH: refused})

        listed = await _asked(provider, **BEDROCK)

        assert listed.credentials is CredentialCheck.REFUSED

    async def test_any_other_error_is_a_failed_listing_with_bedrocks_reason(self):
        throttled = aws_error(429, 'ThrottlingException', 'Too many requests, please wait before trying again.')
        provider = RoutedProvider({PROFILES_PATH: throttled, FOUNDATION_PATH: throttled})

        listed = await _asked(provider, **BEDROCK)

        assert (listed.listing, listed.credentials, listed.detail) == (
            ListingState.FAILED,
            CredentialCheck.NOT_CHECKED,
            'Bedrock answered 429: Too many requests, please wait before trying again.',
        )

    async def test_no_keys_from_the_cloud_is_refused_and_bedrock_is_not_asked(self):
        provider = RoutedProvider({})

        listed = await _asked(provider, cloud=FakeCloud(fail=True), **BEDROCK)

        assert (listed.listing, listed.credentials, listed.reachable, listed.detail) == (
            ListingState.FAILED,
            CredentialCheck.REFUSED,
            None,
            'Could not get credentials with the assumed IAM role',
        )
        assert provider.sent == []

    async def test_a_private_endpoint_is_not_listable_and_nothing_is_asked(self):
        provider, cloud = RoutedProvider({}), FakeCloud()

        listed = await _asked(
            provider,
            cloud=cloud,
            **BEDROCK,
            base_url='https://vpce-0a1b2c3d.bedrock-runtime.eu-central-1.vpce.amazonaws.com',
        )

        assert (listed.listing, listed.credentials, listed.detail) == (
            ListingState.NOT_LISTABLE,
            CredentialCheck.NOT_CHECKED,
            'A private Bedrock endpoint has no model listing beside it: add each model by its id and test it',
        )
        assert (provider.sent, cloud.fetches) == ([], [])

    async def test_a_brief_listing_asks_for_one_profile_only(self):
        provider = RoutedProvider({PROFILES_PATH: profiles_page(SONNET_PROFILE, next_token='more')})

        listed = await _asked(provider, brief=True, **BEDROCK)

        assert [str(request.url) for request in provider.sent] == [
            'https://bedrock.eu-central-1.amazonaws.com/inference-profiles?maxResults=1'
        ]
        assert listed.listing is ListingState.LISTED

    async def test_nothing_answering_is_unreachable(self):
        listed = await _asked(RoutedProvider({}, unreachable=True), **BEDROCK)

        assert (listed.listing, listed.reachable) == (ListingState.FAILED, False)


class TestTheCloudsThatDoNotList:
    @pytest.mark.parametrize(
        ('fields', 'detail'),
        [
            (
                {'kind': 'vertex_anthropic', 'project': 'p1', 'region': 'us-east5'},
                'Vertex AI does not list the models a project may call: add each model by its id and test it',
            ),
            (
                {'kind': 'vertex_openai', 'project': 'p1', 'region': 'global', 'credential': SERVICE_ACCOUNT},
                'Vertex AI does not list the models a project may call: add each model by its id and test it',
            ),
            (
                {
                    'kind': 'azure_anthropic',
                    'base_url': 'https://res.services.ai.azure.com/anthropic',
                    'auth': 'client_secret',
                    'auth_settings': {'tenant_id': 't', 'client_id': 'c'},
                    'credential': 'client-secret',
                },
                "An Azure resource's deployments are not listed here: add each deployment by its name and test it",
            ),
        ],
    )
    async def test_a_token_is_obtained_and_nothing_is_listed(self, fields, detail):
        provider, cloud = RoutedProvider({}), FakeCloud()

        listed = await _asked(provider, cloud=cloud, **fields)

        assert listed == ConnectionCheck(
            listing=ListingState.NOT_LISTABLE, credentials=CredentialCheck.OBTAINED, detail=detail
        )
        assert len(cloud.fetches) == 1
        assert provider.sent == []

    async def test_no_token_is_refused_credentials_naming_the_method(self):
        listed = await _asked(
            RoutedProvider({}), cloud=FakeCloud(fail=True), kind='vertex_openai', project='p1', region='us-central1'
        )

        assert (listed.listing, listed.credentials, listed.detail) == (
            ListingState.NOT_LISTABLE,
            CredentialCheck.REFUSED,
            "Could not get credentials with the server's own cloud identity",
        )

    async def test_an_azure_resource_key_is_not_tried(self):
        cloud = FakeCloud()

        listed = await _asked(
            RoutedProvider({}),
            cloud=cloud,
            kind='azure_openai',
            base_url='https://res.openai.azure.com/openai/v1',
            api_key='azure-key',
        )

        assert (listed.listing, listed.credentials) == (ListingState.NOT_LISTABLE, CredentialCheck.NOT_CHECKED)
        assert cloud.fetches == []
