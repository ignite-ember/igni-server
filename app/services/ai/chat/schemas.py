"""The values a chat request carries: who asked, what goes upstream, what comes back."""

from __future__ import annotations

import json
import time
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator, ValidationError

from app.api.base_v1.schema.chat import (
    ChatCompletionChoice,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatMessage,
    CompletionUsage,
)
from app.services.ai.provider_quirks import ForwardedChunk, RepliedMessage, UpstreamConversation
from app.services.ai.token_estimate import TokenEstimator


class ChatCaller(BaseModel):
    """Who a chat request is for, and whose usage it is."""

    user_id: str
    #: Null only for a person in no organisation yet.
    org_id: str | None
    #: An app's own id, or a space's app; None for a person.
    app_id: str | None = None
    #: An app or a space rather than a person: never given a group's model.
    is_machine: bool = False

    @property
    def producer_kind(self) -> str:
        """``person``, ``app`` or ``space``."""
        return self.user_id.partition(':')[0] if self.is_machine else 'person'

    @property
    def producer_id(self) -> str:
        """The person's, app's or space's own id."""
        return self.user_id.partition(':')[2] if self.is_machine else self.user_id


class StreamOptions(BaseModel):
    """The `stream_options` this server asks for when the caller sent none."""

    model_config = ConfigDict(extra='allow')

    include_usage: bool | None = None


#: The fields an OpenAI-compatible request names its longest reply in.
_OUTPUT_LIMITS = ('max_tokens', 'max_completion_tokens')


class UpstreamChatRequest(ChatCompletionRequest):
    """The body sent to a node: the caller's request, repaired, with the model chosen.

    The model lives only here, so the model sent and the model billed
    cannot drift apart. The caller's request was bounded on the way in;
    these overrides drop the bounds, because a repair may legitimately
    leave a shape the inbound check would refuse.
    """

    model: str
    messages: list[ChatMessage]
    n: int | None = None
    max_tokens: int | None = None

    @classmethod
    def for_upstream(cls, body: ChatCompletionRequest, *, model: str) -> UpstreamChatRequest:
        """The caller's *body*, for *model*, with each provider's repairs applied once.

        A caller's own `stream_options` passes through as sent; only a
        stream that has none asks for usage.
        """
        draft = body.model_dump(exclude_none=True, exclude={'messages'})
        draft['model'] = model
        draft['messages'] = UpstreamConversation(messages=body.messages).repaired()
        if body.stream:
            draft.setdefault('stream_options', StreamOptions(include_usage=True).model_dump(exclude_none=True))
        return cls.model_validate(draft)

    def retarget(self, model: str) -> UpstreamChatRequest:
        """The same request for a different node's model."""
        return self.model_copy(update={'model': model})

    def held_to(self, ceiling: int | None) -> UpstreamChatRequest:
        """The request with `max_tokens` and `max_completion_tokens` held to *ceiling*; None leaves them as sent."""
        if ceiling is None:
            return self
        held = {
            name: ceiling
            for name in _OUTPUT_LIMITS
            if isinstance(asked := getattr(self, name, None), int) and asked > ceiling
        }
        return self.model_copy(update=held) if held else self

    def wire(self) -> dict[str, Any]:
        """The JSON body, at the one point it leaves as a dict for `httpx`."""
        return self.model_dump(exclude_none=True)


def _empty_usage_is_none(value: object) -> object:
    """An empty `usage` object says nothing; it must not zero counts already captured."""
    return value or None


#: A node's `usage` block, where `{}` is no report at all.
ReportedUsage = Annotated[CompletionUsage | None, BeforeValidator(_empty_usage_is_none)]


#: The finish reasons a provider gives for an answer it ended itself, which may carry no message.
_ENDED_BY_THE_PROVIDER = frozenset({'length', 'content_filter'})


class UpstreamChoice(BaseModel):
    """One choice of a node's non-streamed answer."""

    index: int | None = None
    message: RepliedMessage
    finish_reason: str | None = None

    @model_validator(mode='before')
    @classmethod
    def _ended_before_a_word(cls, data: Any) -> Any:
        """A choice the provider ended before it wrote anything answered nothing: an empty message.

        Vertex AI's OpenAI-compatible endpoint sends such a Gemini answer with
        no `message` key at all: `{"finish_reason": "length"}` when it ran out
        of tokens while thinking, `{"finish_reason": "content_filter"}` when
        Gemini withheld the text (recitation, safety). Either is the
        provider's answer, counted and billed, and asking another node only
        buys the same ending again. Any other choice without a message is
        still not a completion, and is unreadable.
        """
        if (
            isinstance(data, dict)
            and data.get('message') is None
            and data.get('finish_reason') in _ENDED_BY_THE_PROVIDER
        ):
            return {**data, 'message': {'role': 'assistant'}}
        return data


class UpstreamCompletion(BaseModel):
    """A node's non-streamed 200, validated."""

    id: str = ''
    object: str = 'chat.completion'
    created: int = 0
    model: str = ''
    choices: list[UpstreamChoice] = Field(default_factory=list)
    usage: ReportedUsage = None

    def to_response(self) -> ChatCompletionResponse:
        """The answer this server gives; a choice with no index takes its position."""
        return ChatCompletionResponse(
            id=self.id,
            object=self.object,
            created=self.created,
            model=self.model,
            choices=[
                ChatCompletionChoice(
                    index=choice.index if choice.index is not None else position,
                    message=choice.message,
                    finish_reason=choice.finish_reason,
                )
                for position, choice in enumerate(self.choices)
            ],
            usage=self.usage,
        )


class BilledUsage(BaseModel):
    """A request's tokens as the provider bills them: the row `chat_usage` records.

    Output is everything the model generated, its thinking included,
    whichever way the provider reports it. OpenAI and vLLM count thinking
    inside `completion_tokens` and break it out in
    `completion_tokens_details.reasoning_tokens`. Vertex AI's Gemini
    reports the same breakdown but leaves thinking out of
    `completion_tokens` while `total_tokens` counts it — and Google bills
    it as output. So the part of the reported thinking that the total
    shows outside the prompt and the completion is added to the output;
    a provider whose total is prompt plus completion has none, and adds
    nothing. Thinking is added only when the provider reports thinking:
    a total that is larger for any other reason is left alone.

    The prompt cache's share is `prompt_tokens_details.cached_tokens`
    (OpenAI, Azure OpenAI, vLLM with prefix caching): already within
    `prompt_tokens`, so it is held to it.
    """

    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    #: The provider's thinking count, already within `output_tokens`; None when it reports none.
    reasoning_tokens: int | None = None
    #: The part of `input_tokens` its prompt cache served (`prompt_tokens_details.cached_tokens`); None when it
    #: reports none.
    cache_read_tokens: int | None = None

    @classmethod
    def of(cls, usage: CompletionUsage) -> BilledUsage:
        details = usage.completion_tokens_details
        reasoning = details.reasoning_tokens if details is not None else None
        prompt = usage.prompt_tokens_details
        cached = prompt.cached_tokens if prompt is not None else None
        if cached is not None:
            cached = min(max(cached, 0), usage.prompt_tokens)
        outside_completion = usage.total_tokens - usage.prompt_tokens - usage.completion_tokens
        uncounted_thinking = min(max(outside_completion, 0), reasoning or 0)
        return cls(
            input_tokens=usage.prompt_tokens,
            output_tokens=usage.completion_tokens + uncounted_thinking,
            total_tokens=usage.total_tokens,
            reasoning_tokens=reasoning,
            cache_read_tokens=cached,
        )


class StreamDelta(BaseModel):
    """What one chunk adds to a choice. Only the text is read."""

    content: str | None = None


class StreamChoice(BaseModel):
    delta: StreamDelta | None = None


class StreamChunk(BaseModel):
    """One parsed SSE data line: its text pieces and, at the end, the node's usage."""

    choices: list[StreamChoice] = Field(default_factory=list)
    usage: ReportedUsage = None


class UpstreamLine(BaseModel):
    """One frame from a node's stream, ready to forward, with its chunk when it carried one."""

    frame: str
    chunk: StreamChunk | None = None

    @classmethod
    def from_sse(cls, line: str) -> UpstreamLine | None:
        """The frame for one upstream line; None for a blank one.

        Comments, `[DONE]` and anything unparseable pass through as sent.
        A data line is normalised before it is forwarded, so a client
        never sees a null `content`.
        """
        if not line:
            return None
        if not line.startswith('data: ') or line == 'data: [DONE]':
            return cls(frame=f'{line}\n\n')
        try:
            raw = json.loads(line[6:])
        except json.JSONDecodeError:
            return cls(frame=f'{line}\n\n')
        try:
            payload = ForwardedChunk.model_validate(raw).wire()
        except ValidationError:
            payload = raw
        try:
            chunk = StreamChunk.model_validate(payload)
        except ValidationError:
            chunk = None
        return cls(frame=f'data: {json.dumps(payload)}\n\n', chunk=chunk)


class StreamUsage(BaseModel):
    """What a stream has used so far: the row written however it ends."""

    t0: float = Field(default_factory=time.monotonic)
    reported: CompletionUsage | None = None
    output_pieces: list[str] = Field(default_factory=list)
    recorded: bool = False

    @property
    def duration(self) -> float:
        return time.monotonic() - self.t0

    def absorb(self, chunk: StreamChunk) -> None:
        """Take the node's usage when it reports one, and every piece of text."""
        if chunk.usage is not None:
            self.reported = chunk.usage
        for choice in chunk.choices:
            if choice.delta is not None and choice.delta.content:
                self.output_pieces.append(choice.delta.content)

    def start_over(self) -> None:
        """A retry on another node: what the failed attempt produced is not billed."""
        self.output_pieces.clear()
        self.reported = None

    def settle(self, *, estimator: TokenEstimator, request: UpstreamChatRequest) -> CompletionUsage:
        """The node's own count when it gave a non-zero one; otherwise an estimate."""
        if self.reported is not None and self.reported.total_tokens:
            return self.reported
        return estimator.estimate(messages=request.messages, output_pieces=self.output_pieces)
