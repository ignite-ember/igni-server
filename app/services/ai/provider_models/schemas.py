"""What a provider check answers with: one HTTP answer, a model list, a model test's result."""

from __future__ import annotations

import json

from pydantic import BaseModel, ConfigDict, Field

from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.provider_models.enums import CredentialCheck, ListingState, ModelTestOutcome


class ProviderAnswer(BaseModel):
    """One response from a provider: its status, headers and body, and how long it took."""

    model_config = ConfigDict(frozen=True)

    status_code: int
    headers: dict[str, str] = Field(default_factory=dict)
    body: bytes = b''
    latency_ms: float

    def payload(self) -> object | None:
        """The body as JSON; None when it is not JSON."""
        try:
            parsed: object = json.loads(self.body)
        except (ValueError, TypeError):
            return None
        return parsed


class ListedModel(BaseModel):
    """One model a provider listed, by the id it is called with."""

    model_config = ConfigDict(frozen=True)

    id: str = Field(min_length=1, description="The provider's own id, sent as the model when it is called")
    display_name: str | None = Field(default=None, description='What the provider calls it, when it says')


class ConnectionCheck(BaseModel):
    """What asking a provider for its models came to, and what it showed of the address and the credentials."""

    model_config = ConfigDict(frozen=True)

    listing: ListingState = Field(
        description=(
            'listed: the provider answered with its models (possibly none); not_listable: it cannot be asked, so '
            'each model is added by its id and tested; failed: it was asked and did not answer with a list'
        )
    )
    credentials: CredentialCheck = Field(
        description=(
            'accepted: the provider answered a request signed with them; refused: it refused them, or the cloud '
            'gave the server none; obtained: the server got a token, the provider was not asked; not_checked: '
            'nothing asked would say'
        )
    )
    reachable: bool | None = Field(
        default=None, description='True when something answered, False when nothing did, null when nothing was asked'
    )
    models: list[ListedModel] = Field(default_factory=list, description='What the provider listed, in its order')
    detected: list[DetectedLimits] = Field(
        default_factory=list,
        description="The limits the listing reported, for each model that reported any; give them as a create's "
        'detected_limits',
    )
    detail: str | None = Field(default=None, description='For a person: why it could not list, or what refused')
    latency_ms: float | None = Field(default=None, description="How long the provider's listing took")

    @property
    def ids(self) -> list[str]:
        """Every listed id, in the provider's order."""
        return [model.id for model in self.models]


class ModelTestResult(BaseModel):
    """How a one-token request to one model went, and the provider's own reason when it refused."""

    model_config = ConfigDict(frozen=True)

    model: str = Field(description="The provider's own id that was tested")
    outcome: ModelTestOutcome = Field(
        description=(
            'ok: it answered; not_found: no model by that id; no_access: the credentials may not call it; '
            'bad_credentials: the credentials were refused or could not be had; unreachable: nothing answered; '
            "other: any other refusal, said in message"
        )
    )
    latency_ms: float | None = Field(default=None, description='How long the provider took to answer')
    status_code: int | None = Field(
        default=None, description="The provider's HTTP status; null when nothing answered or nothing was sent"
    )
    message: str | None = Field(
        default=None, description="The provider's own message, without addresses or secrets; or why nothing was sent"
    )
