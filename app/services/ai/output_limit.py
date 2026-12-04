"""A model's longest reply on a connection, and who decided it."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict

from app.services.ai.output_limit_source import OutputLimitSource


class OutputLimit(BaseModel):
    """A maximum output in tokens and where it came from."""

    model_config = ConfigDict(frozen=True)

    tokens: int
    source: OutputLimitSource
