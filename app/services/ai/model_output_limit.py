"""The longest reply one model on a connection may write, as an admin set it."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

#: The most a limit may be: far past any model today, so a typo of extra digits is refused.
MAX_OUTPUT_TOKENS_BOUND = 1_000_000


class ModelOutputLimit(BaseModel):
    """One served model's maximum output tokens on one connection; it wins over the connection's and the family's."""

    model_config = ConfigDict(frozen=True)

    model: str = Field(min_length=1, max_length=256, description='A model the connection serves, as callers name it')
    max_output_tokens: int = Field(
        gt=0, le=MAX_OUTPUT_TOKENS_BOUND, description='The longest reply a request for it may ask, in tokens'
    )
