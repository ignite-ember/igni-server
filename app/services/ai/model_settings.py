"""One served model's own settings on a connection; each one left null takes the connection's."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.services.ai.model_output_limit import MAX_OUTPUT_TOKENS_BOUND

#: The most requests at a time a model may be given: past any one deployment, so a typo of extra digits is refused.
MAX_CONCURRENT_BOUND = 10_000


class ModelSettings(BaseModel):
    """A served model's settings on one connection: null is the connection's own value."""

    model_config = ConfigDict(frozen=True)

    model: str = Field(min_length=1, max_length=256, description='A model the connection serves, as callers name it')
    enabled: bool | None = Field(
        default=None, description='False: the connection neither routes nor lists it. Null: routed and listed'
    )
    multimodal: bool | None = Field(
        default=None, description="Whether it accepts images here. Null: the connection's multimodal"
    )
    max_output_tokens: int | None = Field(
        default=None,
        gt=0,
        le=MAX_OUTPUT_TOKENS_BOUND,
        description=(
            "The longest reply a request for it may ask, in tokens. Null: the connection's, else what its "
            'server reported'
        ),
    )
    max_concurrent: int | None = Field(
        default=None,
        gt=0,
        le=MAX_CONCURRENT_BOUND,
        description="Its requests at a time here, within the connection's. Null: only the connection's limit",
    )
    prompt_cache_ttl: Literal['5m', '1h'] | None = Field(
        default=None,
        description=(
            "How long Claude keeps its prompt cache: '1h' costs twice as much to write and pays when replies come "
            'more than five minutes apart. A Claude connection only. Null: five minutes'
        ),
    )

    @property
    def sets_anything(self) -> bool:
        """Whether any setting differs from the connection's."""
        return any(
            value is not None
            for value in (
                self.enabled,
                self.multimodal,
                self.max_output_tokens,
                self.max_concurrent,
                self.prompt_cache_ttl,
            )
        )
