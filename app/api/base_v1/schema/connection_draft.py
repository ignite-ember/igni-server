"""A connection as the add page has it before its models are chosen: where it is and how it signs in.

`PinnedNodeCreate` is this plus the models, the name and the limits, so
the page tests exactly the fields it will save. Secrets go in and never
come out: a refusal names what is wrong, never a value.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from app.services.ai.backend import InferenceBackend
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind

#: What a refusal calls a connection that has no name yet.
DRAFT_NAME = 'new connection'


class ConnectionDraft(BaseModel):
    """Where a connection is served and how it authenticates."""

    # Never echo a value in a 422: it may be a key or a credential.
    model_config = ConfigDict(hide_input_in_errors=True)

    kind: BackendKind = Field(
        default=BackendKind.OPENAI,
        description='openai (a GPU node or any OpenAI-compatible API), or a cloud: azure_openai, vertex_openai, '
        'anthropic, bedrock, vertex_anthropic, azure_anthropic',
    )
    base_url: str = Field(
        default='',
        description=(
            "Where the API is served, e.g. http://gpu-3:8000/v1, or an Azure resource's .../openai/v1. "
            'Built from project and region for vertex_openai.'
        ),
    )
    api_key: str | None = Field(
        default=None, description="Only if the node is behind an auth proxy; an Azure resource's key"
    )
    region: str | None = Field(
        default=None, description='Vertex AI or Bedrock: where the model runs, e.g. europe-west4, eu-central-1'
    )
    project: str | None = Field(default=None, description='Vertex AI: the Google Cloud project')
    auth: AuthMethod | None = Field(
        default=None,
        description='How requests are authenticated; GET /inference/auth-methods lists what each kind offers',
    )
    auth_settings: dict[str, str] = Field(
        default_factory=dict,
        description="The method's settings, not secret: an Azure client_id and tenant_id, a service_account",
    )
    credential: str | None = Field(
        default=None,
        description="The method's secret when it has one: an Azure client secret, a Google service-account key (JSON)",
    )

    def draft_backend(self, *, model: str | None = None) -> InferenceBackend:
        """The draft as the router would see it, serving *model* when one is tested. Raises `BackendInvalid`."""
        return InferenceBackend.validated(
            id=DRAFT_NAME,
            kind=self.kind,
            base_url=self.base_url,
            models=[model or DRAFT_NAME],
            api_key=self.api_key or None,
            region=self.region,
            project=self.project,
            credential=self.credential or None,
            auth=self.auth,
            auth_settings=self.auth_settings,
        )
