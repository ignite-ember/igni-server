"""DocChain's watch events as igni server takes them, and an organisation's watch as its admin sets it.

The events are DocChain's (its `docs/WATCHES.md`, "Webhooks" and "Decisions"); only what igni server acts on is read,
and anything else in them is left alone, so DocChain can add to them.
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

#: A webhook call carries at most 100 events; their ids and recipients make it a few hundred kilobytes at most.
MAX_BATCH_BYTES = 1_000_000


class WatchRecipient(BaseModel):
    model_config = ConfigDict(extra='ignore')

    #: An igni user id.
    user_id: str
    email: str = ''


class DecisionMark(BaseModel):
    """A `decided` event's ledger entry: its place in the document's ledger, and approve, reject or withdraw."""

    model_config = ConfigDict(extra='ignore')

    seq: int
    kind: str


class WatchEvent(BaseModel):
    model_config = ConfigDict(extra='ignore')

    #: Unique in its watch, and rising: the key an event is taken once by.
    seq: int
    at: datetime
    #: `pending` (an ask waits for a decision) or `decided`; a watch of decisions tells nothing else.
    event: str
    document_id: str
    slug: str
    n: int | None = None
    recipients: list[WatchRecipient] = Field(default_factory=list)
    recipients_more: bool = False
    decision: DecisionMark | None = None
    #: A `pending` event's deciders: the people the ask's policy names, a group as its members, while they may read it.
    approvers: list[WatchRecipient] = Field(default_factory=list)
    #: More deciders than `approvers` lists (over 1,000).
    approvers_more: bool = False


class WatchBatch(BaseModel):
    model_config = ConfigDict(extra='ignore')

    watch_id: str
    watch_name: str = ''
    gap: bool = False
    events: list[WatchEvent] = Field(default_factory=list, max_length=100)


class EventsTaken(BaseModel):
    """What came of a webhook call: events acted on now, and those dropped as already taken."""

    taken: int
    repeats: int


class DecisionWatchSet(BaseModel):
    """The organisation's watch of decisions in its DocChain, and the signing secret DocChain showed for its webhook."""

    watch_id: str = Field(min_length=1, max_length=200)
    secret: str = Field(min_length=16, max_length=500, repr=False)


class DecisionWatchView(BaseModel):
    """Where DocChain is to send the organisation's events, and the watch they are taken from. Never the secret."""

    webhook_url: str
    watch_id: str | None = None
    set_at: datetime | None = None
