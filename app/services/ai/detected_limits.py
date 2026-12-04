"""What a server's own model listing said of one model's limits."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class DetectedLimits(BaseModel):
    """One listed model's longest reply and context, as its server reported them; None where it said nothing."""

    model_config = ConfigDict(frozen=True)

    model: str = Field(min_length=1, description='The model as the server listed it')
    max_output_tokens: int | None = Field(
        default=None, gt=0, description='The longest reply the server says it may write, in tokens'
    )
    context_length: int | None = Field(
        default=None, gt=0, description='The prompt and reply together the server says it holds, in tokens'
    )

    @property
    def reports_anything(self) -> bool:
        """Whether the server said either limit."""
        return self.max_output_tokens is not None or self.context_length is not None
