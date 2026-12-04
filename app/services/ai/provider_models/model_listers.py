"""The lister for each kind, built once over one credentials cache and one way of making HTTP clients."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType

import httpx

from app.services.ai.backend import InferenceBackend
from app.services.ai.provider_models.anthropic_lister import AnthropicModelLister
from app.services.ai.provider_models.bedrock_lister import BedrockModelLister
from app.services.ai.provider_models.model_lister import ModelLister
from app.services.ai.provider_models.openai_lister import OpenAiModelLister
from app.services.ai.provider_models.provider_http import ClientFactory
from app.services.ai.provider_models.schemas import ConnectionCheck
from app.services.ai.provider_models.unlisted_lister import UnlistedModelLister
from app.services.ai.providers.credentials import CloudCredentials
from app.services.ai.providers.kinds import BackendKind

#: Which lister asks each kind.
LISTERS: Mapping[BackendKind, type[ModelLister]] = MappingProxyType(
    {
        BackendKind.OPENAI: OpenAiModelLister,
        BackendKind.ANTHROPIC: AnthropicModelLister,
        BackendKind.BEDROCK: BedrockModelLister,
        BackendKind.VERTEX_OPENAI: UnlistedModelLister,
        BackendKind.VERTEX_ANTHROPIC: UnlistedModelLister,
        BackendKind.AZURE_OPENAI: UnlistedModelLister,
        BackendKind.AZURE_ANTHROPIC: UnlistedModelLister,
    }
)


class ModelListers:
    """Asks any backend's provider for its models, by the backend's kind."""

    def __init__(self, *, credentials: CloudCredentials, client_factory: ClientFactory = httpx.AsyncClient) -> None:
        self._listers = {
            kind: lister(credentials=credentials, client_factory=client_factory) for kind, lister in LISTERS.items()
        }

    async def ask(self, backend: InferenceBackend, *, brief: bool = False) -> ConnectionCheck:
        """What *backend*'s provider lists, or why it could not."""
        return await self._listers[backend.kind].ask(backend, brief=brief)
