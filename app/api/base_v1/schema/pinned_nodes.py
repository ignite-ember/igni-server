"""The portal's backends: what an admin adds and edits, what it gets back, and what each kind offers.

Apart from ``nodes.py``'s registration and fleet-status shapes because
these carry secrets in, and must never carry them out: ``api_key`` and
``credential`` go in and come back only as ``has_api_key`` and
``has_credential``. A refusal never echoes them either — inputs are
hidden in validation errors, and the backend's own rules answer in their
own words (``InferenceBackend.validated``).
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.db.sql.models.inference_node import InferenceNode
from app.db.sql.schemas.inference_node import NodeChanges
from app.services.ai.backend import InferenceBackend
from app.services.ai.connection_scope import ConnectionScope
from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.model_output_limit import ModelOutputLimit
from app.services.ai.model_settings import ModelSettings
from app.services.ai.providers.auth import AuthMethod, METHODS, SecretSlot
from app.services.ai.providers.kinds import BackendKind, Wire


class PinnedNodeCreate(BaseModel):
    """A node an admin is adding by hand: a GPU node, or a cloud model provider."""

    # Never echo a value in a 422: it may be a key or a credential.
    model_config = ConfigDict(hide_input_in_errors=True)

    node_id: str = Field(
        min_length=1,
        max_length=128,
        # The id is built from the name, and ids namespace Redis keys, so
        # the characters are constrained rather than trusted — a colon
        # would let one node reach outside its own gauge.
        pattern=r'^[A-Za-z0-9._-]+$',
        description=(
            "The connection's name, unique among the organisation's own connections. "
            'The server gives the connection its own id: this name plus a random suffix'
        ),
    )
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
    # Usually discovered rather than typed: POST /inference/nodes/discover
    # asks the node what it serves, which is the only way to get LoRA
    # adapter names right.
    models: list[str] = Field(min_length=1, description='Model ids to route here, base plus any LoRA adapters')
    api_key: str | None = Field(
        default=None, description="Only if the node is behind an auth proxy; an Azure resource's key"
    )
    max_concurrent: int = Field(default=64, gt=0, description="Roughly the vLLM instance's --max-num-seqs")
    multimodal: bool = False
    max_output_tokens: int | None = Field(
        default=None,
        gt=0,
        description=(
            'The longest reply a request may ask of it, in tokens; a request asking for more is held to it. '
            "Null leaves each model to what its server's model listing reported, else the provider's own maximum"
        ),
    )
    prompt_cache_ttl: Literal['5m', '1h'] | None = Field(
        default=None,
        description=(
            "How long Claude keeps a prompt cache for this connection's models: 1h costs twice as much to write and "
            "pays when replies come more than five minutes apart; a model's own setting wins. A Claude connection "
            'only. Null: five minutes'
        ),
    )
    model_settings: list[ModelSettings] = Field(
        default_factory=list,
        description=(
            "Each served model's own settings, at most one entry per model; a null setting, or a model left out, "
            "takes the connection's (max_concurrent, multimodal, max_output_tokens) and is enabled"
        ),
    )
    model_max_output_tokens: list[ModelOutputLimit] | None = Field(
        default=None,
        description="Deprecated: give model_settings. Each entry is taken as that model's max_output_tokens",
        json_schema_extra={'deprecated': True},
    )
    discovered_models: list[str] | None = Field(
        default=None,
        description=(
            'An own server: every model POST /inference/nodes/discover found, served or not, kept so the portal '
            'can offer the rest later; POST /inference/nodes/{node_id}/discover refreshes it'
        ),
    )
    detected_limits: list[DetectedLimits] = Field(
        default_factory=list,
        description=(
            'An own server: the limits POST /inference/nodes/discover reported for each model (its detected), '
            'used where neither the model nor the connection sets a maximum; ignored for a cloud'
        ),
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
    model_ids: dict[str, str] = Field(
        default_factory=dict, description="The provider's own name for a model, e.g. an Azure deployment"
    )
    org_id: str | None = Field(
        default=None,
        description=(
            'The organisation the connection belongs to: every connection belongs to one, and only its traffic '
            'routes there. A super admin may name any; absent is the organisation the caller is acting in'
        ),
    )

    @model_validator(mode='after')
    def _takes_the_deprecated_output_limits(self) -> PinnedNodeCreate:
        """`model_max_output_tokens`, as the release before took it, becomes `model_settings`."""
        _take_output_limits(self)
        return self

    def backend(self) -> InferenceBackend:
        """The node as the router will see it. Raises `BackendInvalid` naming every rule it breaks."""
        return InferenceBackend.validated(
            id=self.node_id,
            kind=self.kind,
            base_url=self.base_url,
            models=self.models,
            api_key=self.api_key or None,
            max_concurrent=self.max_concurrent,
            multimodal=self.multimodal,
            max_output_tokens=self.max_output_tokens,
            prompt_cache_ttl=self.prompt_cache_ttl,
            model_settings=self.model_settings,
            region=self.region,
            project=self.project,
            credential=self.credential or None,
            model_ids=self.model_ids,
            auth=self.auth,
            auth_settings=self.auth_settings,
        )


class PinnedNodeUpdate(BaseModel):
    """A partial edit. Everything optional; absent means unchanged."""

    # Never echo a value in a 422: it may be a key or a credential.
    model_config = ConfigDict(hide_input_in_errors=True)

    # An empty string goes back to the kind's own address — Anthropic's API —
    # and is refused for a kind that has none.
    base_url: str | None = None
    models: list[str] | None = Field(default=None, min_length=1)
    # Absent leaves the stored credential alone; an explicit empty string
    # clears it. The portal never sends the key back, so treating absent
    # as "clear" would wipe it on every edit of anything else.
    api_key: str | None = None
    max_concurrent: int | None = Field(default=None, gt=0)
    multimodal: bool | None = None
    #: A number, or null to leave each model to what its server reported; absent leaves it unchanged.
    max_output_tokens: int | None = Field(default=None, gt=0)
    #: `5m` or `1h` for a Claude connection's models, or null for five minutes; absent leaves it unchanged.
    prompt_cache_ttl: Literal['5m', '1h'] | None = None
    #: Every served model's own settings, replacing those set before; `[]` clears them, absent leaves them.
    model_settings: list[ModelSettings] | None = None
    model_max_output_tokens: list[ModelOutputLimit] | None = Field(
        default=None,
        description="Deprecated: give model_settings. Each entry is taken as that model's max_output_tokens",
        json_schema_extra={'deprecated': True},
    )
    enabled: bool | None = None
    region: str | None = None
    project: str | None = None
    # As ``api_key``: absent leaves the stored credential alone, an empty
    # string clears it.
    credential: str | None = None
    model_ids: dict[str, str] | None = None
    # A new method drops the secret and the settings the old one used,
    # unless this edit gives them.
    auth: AuthMethod | None = None
    auth_settings: dict[str, str] | None = None

    @field_validator('base_url')
    @classmethod
    def _base_url_is_absolute(cls, base_url: str | None) -> str | None:
        # A field validator, so a 422 carries this field's value and not the
        # whole body, whose api_key or credential it would echo.
        if base_url and not base_url.startswith(('http://', 'https://')):
            raise ValueError('base_url must start with http:// or https://')
        return base_url

    @model_validator(mode='after')
    def _takes_the_deprecated_output_limits(self) -> PinnedNodeUpdate:
        """`model_max_output_tokens`, as the release before took it, becomes `model_settings`."""
        _take_output_limits(self)
        return self

    def changes(self) -> NodeChanges:
        """The edit, as the persistence layer's own contract.

        `exclude_unset` is the whole semantics: absent means unchanged, and
        an explicitly empty `api_key` means clear it. Dumping everything
        would turn every edit into a write of every field.
        """
        return NodeChanges(**self.model_dump(exclude_unset=True, exclude={'model_max_output_tokens'}))


class PinnedNodeView(BaseModel):
    """A node added here, as the portal gets it back.

    No ``api_key`` or ``credential``: they go in and are never returned.
    An admin who needs to change one sets a new one.
    """

    node_id: str
    #: What the admin called it: the name it was added under, or the id when it predates names.
    name: str
    base_url: str
    models: list[str]
    max_concurrent: int
    multimodal: bool
    #: The longest reply a request may ask of it; null leaves each model to what its server reported.
    max_output_tokens: int | None = None
    #: How long Claude keeps a prompt cache for its models; null is five minutes. A model's own setting wins.
    prompt_cache_ttl: Literal['5m', '1h'] | None = None
    #: Each served model's own settings, winning over the connection's for that model; a model left out has none.
    model_settings: list[ModelSettings] = Field(default_factory=list)
    #: What an own server listed when last asked, served or not; null when never asked (always, for a cloud).
    discovered_models: list[str] | None = None
    #: What that listing reported of each model's maximum output and context length; empty when nothing.
    detected_limits: list[DetectedLimits] = Field(default_factory=list)
    enabled: bool
    has_api_key: bool
    kind: BackendKind
    region: str | None
    project: str | None
    model_ids: dict[str, str]
    auth: AuthMethod
    auth_settings: dict[str, str]
    # As ``has_api_key``: whether one is stored, never what it is.
    has_credential: bool
    #: Always one organisation's own: nothing added in the portal is shared.
    scope: ConnectionScope
    #: The organisation the connection belongs to.
    owner_org_id: str

    @classmethod
    def of(cls, node: InferenceNode, *, org_id: str) -> PinnedNodeView:
        """Project a stored node for the portal."""
        return cls(
            node_id=str(node.node_id),
            name=str(node.name or node.node_id),
            base_url=str(node.base_url),
            models=list(node.models or []),
            max_concurrent=int(node.max_concurrent),
            multimodal=bool(node.multimodal),
            max_output_tokens=node.max_output_tokens,
            prompt_cache_ttl=node.prompt_cache_ttl,  # type: ignore[arg-type]
            model_settings=[ModelSettings.model_validate(setting) for setting in node.model_settings],
            discovered_models=None if node.discovered_models is None else [str(m) for m in node.discovered_models],
            detected_limits=[DetectedLimits.model_validate(found) for found in node.detected_limits],
            enabled=bool(node.enabled),
            has_api_key=bool(node.api_key),
            kind=BackendKind(node.kind),
            region=node.region,
            project=node.project,
            model_ids=dict(node.model_ids),
            auth=AuthMethod(node.auth),
            auth_settings=dict(node.auth_settings),
            has_credential=bool(node.credential),
            scope=ConnectionScope.ORGANIZATION,
            owner_org_id=org_id,
        )


def _take_output_limits(body: PinnedNodeCreate | PinnedNodeUpdate) -> None:
    """Move a body's deprecated `model_max_output_tokens` into its `model_settings`; refused alongside them."""
    limits = body.model_max_output_tokens
    if limits is None:
        return
    if 'model_settings' in body.model_fields_set:
        raise ValueError('give model_settings only: model_max_output_tokens is deprecated')
    body.model_settings = [
        ModelSettings(model=limit.model, max_output_tokens=limit.max_output_tokens) for limit in limits
    ]
    body.model_max_output_tokens = None


class AuthMethodView(BaseModel):
    """One way a kind of backend can authenticate, for the portal to build its form from."""

    method: AuthMethod
    #: Settings the method needs, not secret.
    settings: list[str]
    #: Settings it takes but does not need: a role's external ID.
    optional: list[str]
    #: Where its secret goes, or none.
    secret: SecretSlot
    #: Signs as the server itself: offered for shared connections only, never an organisation's own.
    server_identity: bool


class BackendKindView(BaseModel):
    """A kind of backend and the methods it offers, the first being its default."""

    kind: BackendKind
    wire: Wire
    methods: list[AuthMethodView]

    @classmethod
    def every(cls) -> list[BackendKindView]:
        """Every kind, from the server's own table."""
        return [
            cls(
                kind=kind,
                wire=kind.wire,
                methods=[
                    AuthMethodView(
                        method=method,
                        settings=list(spec.settings),
                        optional=list(spec.optional),
                        secret=spec.secret,
                        server_identity=method.uses_server_identity,
                    )
                    for method, spec in methods.items()
                ],
            )
            for kind, methods in METHODS.items()
        ]
