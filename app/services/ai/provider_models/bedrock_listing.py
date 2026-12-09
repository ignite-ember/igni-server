"""Bedrock's two listings, read for the Claude models igni's Anthropic-wire invoke can call.

* ``ListInferenceProfiles`` — a profile is kept when it is ``ACTIVE`` and
  every model it routes to is a Claude foundation model. A system-defined
  profile is called by its id (``eu.anthropic.claude-...``), an
  application profile by its ARN.
* ``ListFoundationModels`` — a model is kept when Anthropic provides it, it
  writes text, and it takes ``ON_DEMAND`` calls by its bare id; one served
  only through a profile is the profile's to list.

Neither says whether the account may call the model: that is the model test's.
https://docs.aws.amazon.com/bedrock/latest/APIReference/API_ListInferenceProfiles.html
https://docs.aws.amazon.com/bedrock/latest/APIReference/API_ListFoundationModels.html
"""

from __future__ import annotations

from app.services.ai.provider_models.constants import BEDROCK_CLAUDE_ARN, BEDROCK_PROVIDER
from app.services.ai.provider_models.schemas import ListedModel

#: A profile's states, of which only this one serves.
_ACTIVE_PROFILE = 'ACTIVE'
#: A profile Bedrock defines, called by its id; any other (an application profile) by its ARN.
_SYSTEM_DEFINED = 'SYSTEM_DEFINED'
#: A foundation model's lifecycle states that still take calls.
_SERVING_LIFECYCLE = frozenset({'ACTIVE', 'LEGACY'})


class BedrockListing:
    """The Claude models in one page of either listing; anything unrecognised yields nothing rather than raising."""

    @classmethod
    def profiles(cls, payload: object) -> list[ListedModel]:
        """The active profiles in a `ListInferenceProfiles` page that route only to Claude."""
        found: list[ListedModel] = []
        for entry in cls._entries(payload, 'inferenceProfileSummaries'):
            routes = entry.get('models')
            arns = (
                [route.get('modelArn') for route in routes if isinstance(route, dict)]
                if isinstance(routes, list)
                else []
            )
            if entry.get('status') != _ACTIVE_PROFILE or not arns:
                continue
            if not all(isinstance(arn, str) and BEDROCK_CLAUDE_ARN in arn for arn in arns):
                continue
            called = (
                entry.get('inferenceProfileId')
                if entry.get('type') == _SYSTEM_DEFINED
                else entry.get('inferenceProfileArn')
            )
            if isinstance(called, str) and called:
                found.append(ListedModel(id=called, display_name=cls._text(entry.get('inferenceProfileName'))))
        return found

    @classmethod
    def foundation_models(cls, payload: object) -> list[ListedModel]:
        """The Claude text models in a `ListFoundationModels` answer that take on-demand calls by id."""
        found: list[ListedModel] = []
        for entry in cls._entries(payload, 'modelSummaries'):
            lifecycle = entry.get('modelLifecycle')
            status = lifecycle.get('status') if isinstance(lifecycle, dict) else None
            if (
                entry.get('providerName') != BEDROCK_PROVIDER
                or not cls._holds(entry.get('outputModalities'), 'TEXT')
                or not cls._holds(entry.get('inferenceTypesSupported'), 'ON_DEMAND')
                or (status is not None and status not in _SERVING_LIFECYCLE)
            ):
                continue
            model_id = entry.get('modelId')
            if isinstance(model_id, str) and model_id:
                found.append(ListedModel(id=model_id, display_name=cls._text(entry.get('modelName'))))
        return found

    @staticmethod
    def next_token(payload: object) -> str | None:
        """The token for the next page of profiles, when there is one."""
        token = payload.get('nextToken') if isinstance(payload, dict) else None
        return token if isinstance(token, str) and token else None

    @staticmethod
    def _entries(payload: object, field: str) -> list[dict[str, object]]:
        entries = payload.get(field) if isinstance(payload, dict) else None
        return [entry for entry in entries if isinstance(entry, dict)] if isinstance(entries, list) else []

    @staticmethod
    def _holds(values: object, wanted: str) -> bool:
        return isinstance(values, list) and wanted in values

    @staticmethod
    def _text(value: object) -> str | None:
        return value if isinstance(value, str) and value else None
