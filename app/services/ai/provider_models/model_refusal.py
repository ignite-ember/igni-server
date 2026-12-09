"""How a provider's refusal of a one-token model test reads: which outcome, and what it said.

* 401 — the credentials (AWS: a 403 naming bad keys, such as
  ``UnrecognizedClientException``, says the same).
* 403 — good credentials that may not call the model: Anthropic's
  ``permission_error``, Bedrock's ``AccessDeniedException``, Google's
  ``PERMISSION_DENIED``.
* 404 — no model by that id: Anthropic's ``not_found_error``, OpenAI's
  ``model_not_found``, Azure's ``DeploymentNotFound``, Bedrock's
  ``ResourceNotFoundException``, and Bedrock's 400 "The provided model
  identifier is invalid".
"""

from __future__ import annotations

from app.services.ai.provider_models.aws_error import AwsError
from app.services.ai.provider_models.enums import ModelTestOutcome
from app.services.ai.provider_models.schemas import ProviderAnswer
from app.services.ai.providers.kinds import BackendKind
from app.services.ai.upstream_reason import UpstreamReason

#: Bedrock's validation message for a model id it does not know.
_BEDROCK_UNKNOWN_ID = 'model identifier is invalid'
#: OpenAI's name for the output limit its reasoning models refuse, and the one they take instead.
_LEGACY_LIMIT = 'max_tokens'
_UNSUPPORTED = 'unsupported_parameter'


class ModelRefusal:
    """One non-200 answer to a model test, read for its outcome and its scrubbed message."""

    def __init__(self, answer: ProviderAnswer, *, kind: BackendKind) -> None:
        self._answer = answer
        self._kind = kind
        self._reason = UpstreamReason.of(answer.body)

    @property
    def message(self) -> str | None:
        """The provider's own message, without addresses or secrets."""
        return self._reason.message if self._reason is not None else None

    @property
    def outcome(self) -> ModelTestOutcome:
        status = self._answer.status_code
        if status == 401:
            return ModelTestOutcome.BAD_CREDENTIALS
        if status == 403:
            aws_bad_keys = self._kind is BackendKind.BEDROCK and AwsError(self._answer).bad_credentials
            return ModelTestOutcome.BAD_CREDENTIALS if aws_bad_keys else ModelTestOutcome.NO_ACCESS
        if status == 404 or self._bedrock_unknown_id:
            return ModelTestOutcome.NOT_FOUND
        return ModelTestOutcome.OTHER

    @property
    def wants_max_completion_tokens(self) -> bool:
        """An OpenAI reasoning model refusing ``max_tokens``: it takes ``max_completion_tokens`` instead."""
        if self._answer.status_code != 400:
            return False
        payload = self._answer.payload()
        error = payload.get('error') if isinstance(payload, dict) else None
        if not isinstance(error, dict):
            return False
        message = error.get('message')
        return error.get('param') == _LEGACY_LIMIT or (
            error.get('code') == _UNSUPPORTED and isinstance(message, str) and f"'{_LEGACY_LIMIT}'" in message
        )

    @property
    def _bedrock_unknown_id(self) -> bool:
        return (
            self._kind is BackendKind.BEDROCK
            and self._answer.status_code == 400
            and self.message is not None
            and _BEDROCK_UNKNOWN_ID in self.message
        )
