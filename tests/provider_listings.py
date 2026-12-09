"""Provider answers as their official docs show them, for the listing and model-test tests to share.

* Anthropic ``GET /v1/models``: https://platform.claude.com/docs/en/api/models-list
* Bedrock ``ListInferenceProfiles``:
  https://docs.aws.amazon.com/bedrock/latest/APIReference/API_ListInferenceProfiles.html
* Bedrock ``ListFoundationModels``:
  https://docs.aws.amazon.com/bedrock/latest/APIReference/API_ListFoundationModels.html
* Bedrock's errors: https://docs.aws.amazon.com/bedrock/latest/APIReference/CommonErrors.html
"""

from __future__ import annotations

from typing import Any

import httpx

_CAPABILITY = {'supported': True}


def claude_model(model_id: str, name: str, *, max_tokens: int | None, max_input_tokens: int | None) -> dict[str, Any]:
    """One `ModelInfo`, with every field the docs list."""
    return {
        'id': model_id,
        'capabilities': {'batch': _CAPABILITY, 'image_input': _CAPABILITY, 'pdf_input': _CAPABILITY},
        'created_at': '2026-09-21T00:00:00Z',
        'deprecated_at': None,
        'display_name': name,
        'lifecycle': 'active',
        'line': 'opus',
        'max_input_tokens': max_input_tokens,
        'max_tokens': max_tokens,
        'retires_at': None,
        'type': 'model',
    }


def anthropic_page(*models: dict[str, Any], has_more: bool = False) -> dict[str, Any]:
    """One page of `GET /v1/models`."""
    return {
        'data': list(models),
        'first_id': models[0]['id'] if models else None,
        'has_more': has_more,
        'last_id': models[-1]['id'] if models else None,
    }


OPUS = claude_model('claude-opus-5-5', 'Claude Opus 5.5', max_tokens=128_000, max_input_tokens=1_000_000)
SONNET = claude_model('claude-sonnet-4-5-20250929', 'Claude Sonnet 4.5', max_tokens=64_000, max_input_tokens=200_000)
#: A model the listing reports no limits for.
HAIKU = claude_model('claude-haiku-4-5-20251001', 'Claude Haiku 4.5', max_tokens=None, max_input_tokens=None)

_REGION = 'eu-central-1'


def _foundation_arn(model_id: str) -> str:
    return f'arn:aws:bedrock:{_REGION}::foundation-model/{model_id}'


def profile(
    profile_id: str,
    name: str,
    *models: str,
    profile_type: str = 'SYSTEM_DEFINED',
    status: str = 'ACTIVE',
    arn: str | None = None,
) -> dict[str, Any]:
    """One `InferenceProfileSummary` routing to the foundation models *models*."""
    return {
        'createdAt': '2025-09-29T00:00:00Z',
        'description': f'Routes requests to {name}',
        'inferenceProfileArn': arn or f'arn:aws:bedrock:{_REGION}:123456789012:inference-profile/{profile_id}',
        'inferenceProfileId': profile_id,
        'inferenceProfileName': name,
        'models': [{'modelArn': _foundation_arn(model)} for model in models],
        'status': status,
        'type': profile_type,
        'updatedAt': '2025-09-29T00:00:00Z',
    }


def foundation_model(
    model_id: str,
    name: str,
    *,
    provider: str = 'Anthropic',
    inference: tuple[str, ...] = ('ON_DEMAND',),
    output: tuple[str, ...] = ('TEXT',),
    status: str = 'ACTIVE',
) -> dict[str, Any]:
    """One `FoundationModelSummary`."""
    return {
        'customizationsSupported': [],
        'inferenceTypesSupported': list(inference),
        'inputModalities': ['TEXT', 'IMAGE'],
        'modelArn': _foundation_arn(model_id),
        'modelId': model_id,
        'modelLifecycle': {'status': status},
        'modelName': name,
        'outputModalities': list(output),
        'providerName': provider,
        'responseStreamingSupported': True,
    }


SONNET_PROFILE = profile(
    'eu.anthropic.claude-sonnet-4-5-20250929-v1:0',
    'EU Claude Sonnet 4.5',
    'anthropic.claude-sonnet-4-5-20250929-v1:0',
)
#: A profile routing to Meta's model, which the Anthropic-wire invoke cannot call.
LLAMA_PROFILE = profile('eu.meta.llama3-2-3b-instruct-v1:0', 'EU Llama 3.2 3B', 'meta.llama3-2-3b-instruct-v1:0')
#: An application profile an operator made: called by its ARN.
TEAM_PROFILE = profile(
    'a1b2c3d4e5f6',
    'Team Claude',
    'anthropic.claude-sonnet-4-5-20250929-v1:0',
    profile_type='APPLICATION',
    arn='arn:aws:bedrock:eu-central-1:123456789012:application-inference-profile/a1b2c3d4e5f6',
)
#: A profile no longer serving.
RETIRED_PROFILE = profile(
    'eu.anthropic.claude-3-sonnet-20240229-v1:0',
    'EU Claude 3 Sonnet',
    'anthropic.claude-3-sonnet-20240229-v1:0',
    status='INACTIVE',
)

#: Called on demand by its bare id.
HAIKU_3 = foundation_model('anthropic.claude-3-haiku-20240307-v1:0', 'Claude 3 Haiku')
#: Served only through a profile, so the profile is what is listed.
SONNET_FOUNDATION = foundation_model(
    'anthropic.claude-sonnet-4-5-20250929-v1:0', 'Claude Sonnet 4.5', inference=('INFERENCE_PROFILE',)
)
#: Another provider's model, which ``byProvider`` should already have left out.
TITAN = foundation_model('amazon.titan-text-express-v1', 'Titan Text G1 - Express', provider='Amazon')


def profiles_page(*profiles: dict[str, Any], next_token: str | None = None) -> httpx.Response:
    """A 200 `ListInferenceProfiles` page."""
    body: dict[str, Any] = {'inferenceProfileSummaries': list(profiles)}
    if next_token:
        body['nextToken'] = next_token
    return httpx.Response(200, json=body)


def foundation_page(*models: dict[str, Any]) -> httpx.Response:
    """A 200 `ListFoundationModels` answer."""
    return httpx.Response(200, json={'modelSummaries': list(models)})


def aws_error(status: int, error_type: str, message: str) -> httpx.Response:
    """An AWS REST-JSON error: its type in `x-amzn-ErrorType`, its message in the body."""
    return httpx.Response(
        status,
        headers={'x-amzn-ErrorType': f'{error_type}:http://internal.amazon.com/coral/com.amazon.bedrock/'},
        json={'message': message},
    )


#: The paths Bedrock's control plane answers.
PROFILES_PATH = '/inference-profiles'
FOUNDATION_PATH = '/foundation-models'
