"""Pydantic schemas for the limits on an agent's turn: the platform's caps, an organisation's own, what igni gets."""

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

    def tightened(self, own: RunLimitsBody) -> EffectiveRunLimits:
        """These limits with *own*'s where they are tighter: a ceiling an organisation cannot pass."""
        tokens = own.max_turn_tokens
        if tokens is None or (self.max_turn_tokens and (tokens == 0 or tokens > self.max_turn_tokens)):
            tokens = self.max_turn_tokens
        return EffectiveRunLimits(
            max_tool_calls=min(self.max_tool_calls, own.max_tool_calls or self.max_tool_calls),
            max_turn_seconds=min(self.max_turn_seconds, own.max_turn_seconds or self.max_turn_seconds),
            max_turn_tokens=tokens,
            detect_loops=self.detect_loops or bool(own.detect_loops),
        )

    def excess(self, own: RunLimitsBody) -> str | None:
        """What in *own* goes past these limits, said for the admin; None when nothing does."""
        if own.max_tool_calls is not None and own.max_tool_calls > self.max_tool_calls:
            return f'The platform allows at most {self.max_tool_calls} tool calls in a turn'
        if own.max_turn_seconds is not None and own.max_turn_seconds > self.max_turn_seconds:
            return f'The platform allows a turn at most {self.max_turn_seconds} seconds'
        if own.max_turn_tokens is not None and self.max_turn_tokens:
            if own.max_turn_tokens == 0 or own.max_turn_tokens > self.max_turn_tokens:
                return f'The platform allows a turn at most {self.max_turn_tokens} tokens'
        if own.detect_loops is False and self.detect_loops:
            return 'The platform stops a turn that repeats a call; an organisation cannot turn that off'
        return None


class RunCapsResponse(RunLimitsBody):
    """The platform's caps as set, and what they come to with igni's defaults."""

    effective: EffectiveRunLimits = Field(default_factory=EffectiveRunLimits)
    #: Who last changed them, by address; null when nobody has, or they are gone.
    updated_by: str | None = None
    updated_at: datetime | None = None


class RunQuotaResponse(RunLimitsBody):
    """An organisation's own limits as set, the platform's caps above them, and what its sessions get."""

    org_id: str
    caps: RunCapsResponse
    effective: EffectiveRunLimits
    updated_by: str | None = None
    updated_at: datetime | None = None


class RunLimitsSettings(BaseModel):
    """The settings entry a group pack carries them in: igni merges it into its `limits` block."""

    limits: EffectiveRunLimits
