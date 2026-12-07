"""A queued live connection that waited its longest and gave up, as the gateway reports it."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class QueueTimeoutReport(BaseModel):
    """`class` and `reason` are kept as sent, known or not."""

    model_config = ConfigDict(populate_by_name=True)

    event_id: str = Field(min_length=1, max_length=100, pattern=r'^[A-Za-z0-9_-]+$')
    at: datetime
    wake_class: str = Field(alias='class', max_length=64)
    reason: str = Field(max_length=64)
    waited_s: int = Field(ge=0)
    #: Its place in line, 1-based as the contract says (§C3.11). The gateway counts from 1 and never sends 0,
    #: so a 0 is a producer's bug and is refused rather than quietly turned into 1.
    position: int = Field(ge=1)


class QueueTimeoutAck(BaseModel):
    event_id: str
    recorded: bool
    """False for a repeat of a report already recorded."""


class QueueTimeoutAudit(BaseModel):
    """The system audit record's detail."""

    model_config = ConfigDict(populate_by_name=True)

    event_id: str
    reason: str
    wake_class: str = Field(alias='class')
    waited_s: int
    position: int
