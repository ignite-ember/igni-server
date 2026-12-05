"""OpenAI-compatible chat completion request/response schemas."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, ValidationError, ValidatorFunctionWrapHandler

from app.services.ai.image_parts import holds_an_image
from app.services.ai.output_limit_source import OutputLimitSource
from app.services.ai.providers.kinds import Wire


class ToolCallFunction(BaseModel):
    """The function an assistant's tool call names. Extra fields are passed through."""

    model_config = ConfigDict(extra='allow')

    name: str | None = None
    #: A JSON string on the wire; some clients send the object itself.
    arguments: str | dict[str, Any] | None = None


class ToolCall(BaseModel):
    """One of an assistant message's `tool_calls`. Extra fields are passed through."""

    model_config = ConfigDict(extra='allow')

    id: str | None = None
    type: str | None = None
    function: ToolCallFunction | None = None


class ChatMessage(BaseModel):
    role: str
    content: str | list | None = None
    reasoning_content: str | None = None
    name: str | None = None
    tool_calls: list[ToolCall] | None = None
    tool_call_id: str | None = None


class ChatCompletionRequest(BaseModel):
    """OpenAI-compatible chat-completion request. Extra fields are passed through to the upstream provider."""

    model_config = {'extra': 'allow'}

    model: str | None = None  # when set, forwarded to upstream and used to filter the key pool
    #: A conversation, not a corpus. 10,000 turns is far past any real
    #: session; 200,000 was accepted before this bound and forwarded on.
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=10_000)
    temperature: float | None = None
    top_p: float | None = None
    #: The one field that multiplies *spend* rather than size, so the body
    #: limit does not cover it: ``n=100000`` was accepted and passed
    #: straight through to the provider. OpenAI's own ceiling is 128; this
    #: product uses 1, so 16 is generous and bounded.
    n: int | None = Field(default=None, ge=1, le=16)
    stream: bool = False
    stop: str | list[str] | None = None
    #: Providers clamp this to the model's own limit, so the bound is only
    #: here to refuse nonsense — ``max_tokens=10000000`` was accepted.
    #: Deliberately well above any current model rather than tracking them.
    max_tokens: int | None = Field(default=None, ge=1, le=1_000_000)
    presence_penalty: float | None = None
    frequency_penalty: float | None = None
    user: str | None = None
    tools: list | None = None
    tool_choice: str | dict | None = None
    response_format: dict | None = None

    @property
    def carries_images(self) -> bool:
        """Whether a message holds an image, so only a connection whose model accepts them should get it."""
        return any(holds_an_image(message.content) for message in self.messages)


# --- Response (non-streaming) ---


class ChatCompletionChoice(BaseModel):
    index: int = 0
    message: ChatMessage
    finish_reason: str | None = None


class CompletionTokensDetails(BaseModel):
    """How the provider breaks the completion down. Passed back whole, fields this server does not read included."""

    model_config = ConfigDict(extra='allow')

    #: Thinking tokens. OpenAI counts them inside `completion_tokens`;
    #: Vertex AI's Gemini counts them outside it, and inside `total_tokens`.
    reasoning_tokens: int | None = None


class PromptTokensDetails(BaseModel):
    """How the provider breaks the prompt down. Passed back whole, fields this server does not read included."""

    model_config = ConfigDict(extra='allow')

    #: The part of `prompt_tokens` the provider's prompt cache served.
    cached_tokens: int | None = None


class CompletionUsage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    #: As the provider sent it, on a non-streamed answer as on a stream's last chunk.
    prompt_tokens_details: PromptTokensDetails | None = None
    #: As the provider sent it, on a non-streamed answer as on a stream's last chunk.
    completion_tokens_details: CompletionTokensDetails | None = None

    @field_validator('prompt_tokens_details', 'completion_tokens_details', mode='wrap')
    @classmethod
    def _unreadable_details_are_none(cls, value: Any, handler: ValidatorFunctionWrapHandler) -> Any:
        """A breakdown this server cannot read is no breakdown: it never makes the answer unreadable."""
        try:
            return handler(value)
        except ValidationError:
            return None


class ChatCompletionResponse(BaseModel):
    id: str = ''
    object: str = 'chat.completion'
    created: int = 0
    model: str = ''
    choices: list[ChatCompletionChoice] = Field(default_factory=list)
    usage: CompletionUsage | None = None


# --- Model discovery (GET /chat/models) ---


class ChatModelEntry(BaseModel):
    """One model the caller's effective key pool can serve.

    We deliberately do NOT return the upstream provider ``base_url``
    here — the CLI talks to igni Server's ``/chat/completions``
    endpoint, which proxies to whichever key+URL pair the pool picks.
    Leaking the upstream URL gives the client no useful information
    (it can't bypass the proxy) and exposes routing internals.
    """

    id: str
    #: The API it is served on: ``openai`` here, ``anthropic`` on ``/v1/messages``.
    api: Wire = Wire.OPENAI
    multimodal: bool = Field(
        default=False,
        description="Takes image input: true only when every connection serving it to the caller's organisation does",
    )
    max_output_tokens: int | None = Field(
        default=None,
        description=(
            'The longest reply to ask for, in tokens: the smallest of the connections serving it to the '
            "caller's organisation, each the model's own maximum, else the connection's, else what its server's "
            "model listing reported; null when none is known, and the provider's own maximum applies"
        ),
    )
    max_output_tokens_source: OutputLimitSource | None = Field(
        default=None,
        description=(
            "Where max_output_tokens came from: set (on the model), connection (the connection's default) or "
            "detected (the server's model listing); null with it"
        ),
    )
    context_length: int | None = Field(
        default=None,
        description=(
            "The prompt and reply together, in tokens: the smallest its servers' model listings reported; "
            'null when none did'
        ),
    )
    prompt_cache_ttl: Literal['5m', '1h'] = Field(
        default='5m',
        description=(
            "How long a client should ask Claude to keep its prompt cache, as cache_control's ttl: 1h only when "
            "every connection serving it to the caller's organisation keeps it for an hour"
        ),
    )


class ChatModelsResponse(BaseModel):
    models: list[ChatModelEntry]
