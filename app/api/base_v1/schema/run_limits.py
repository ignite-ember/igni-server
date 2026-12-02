"""Pydantic schemas for the limits on an agent's turn: the server's defaults, an organisation's own, what igni gets."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class RunLimitsBody(BaseModel):
    """The four limits on one turn; null leaves a value to the level above."""

    #: The most tool calls one turn may make.
    max_tool_calls: int | None = Field(default=None, ge=1)
    #: The wall clock for one turn, in seconds.
    max_turn_seconds: int | None = Field(default=None, ge=1)
    #: The token ceiling for one turn; 0 is none.
    max_turn_tokens: int | None = Field(default=None, ge=0)
    #: Whether a turn stops when the same tool is called again with the same arguments.
    detect_loops: bool | None = None


class EffectiveRunLimits(BaseModel):
    """The limits a turn runs under, every value decided: igni-core's `limits` block."""

    max_tool_calls: int = 40
    max_turn_seconds: int = 300
    max_turn_tokens: int = 0
    detect_loops: bool = True

    def overridden(self, own: RunLimitsBody) -> EffectiveRunLimits:
        """These limits with every value *own* sets in place of this one's."""
        return self.model_copy(update=own.model_dump(exclude_none=True))


class RunCapsResponse(RunLimitsBody):
    """The server's defaults as set, and what they come to with igni's own."""

    effective: EffectiveRunLimits = Field(default_factory=EffectiveRunLimits)
    #: Who last changed them, by address; null when nobody has, or they are gone.
    updated_by: str | None = None
    updated_at: datetime | None = None


class RunQuotaResponse(RunLimitsBody):
    """An organisation's own limits as set, the server's defaults under them, and what its sessions get."""

    org_id: str
    defaults: RunCapsResponse
    effective: EffectiveRunLimits
    updated_by: str | None = None
    updated_at: datetime | None = None


class RunLimitsSettings(BaseModel):
    """The settings entry a group pack carries them in: igni merges it into its `limits` block."""

    limits: EffectiveRunLimits
