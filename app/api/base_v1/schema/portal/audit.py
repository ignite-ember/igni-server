"""What the portal shows for one audit event."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class AuditEventView(BaseModel):
    """One recorded action.

    `forwarded_for` is returned alongside `client_host` rather than
    instead of it, matching how the row is stored: one is the peer that
    connected, the other is a header the client chose. Presenting only the
    header would show a spoofable value as fact.
    """

    id: str
    occurred_at: datetime

    actor_user_id: str | None = None
    actor_email: str | None = None
    # Returned even though the endpoint scopes to the caller's own
    # organisation: an exported page of events should say which
    # organisation it describes rather than leaving that implicit, and
    # events with no organisation (a failed sign-in) are distinguishable
    # from scoped ones only if this is present.
    org_id: str | None = None

    method: str
    route: str
    target_type: str | None = None
    target_id: str | None = None

    status_code: int
    outcome: str

    client_host: str | None = None
    forwarded_for: str | None = None
    user_agent: str | None = None

    detail: dict[str, Any] | None = None

    #: The event's place in the trail's hash chain.
    seq: int | None = None
    #: The hash of the event before it.
    prev_hash: str | None = None
    #: SHA-256 of this event and `prev_hash` (`docs/AUDIT_CHAIN.md`).
    hash: str | None = None

    @classmethod
    def of(cls, row: Any) -> AuditEventView:
        return cls(
            id=str(row.id),
            occurred_at=row.occurred_at,
            actor_user_id=str(row.actor_user_id) if row.actor_user_id else None,
            actor_email=str(row.actor_email) if row.actor_email else None,
            org_id=str(row.org_id) if row.org_id else None,
            method=str(row.method),
            route=str(row.route),
            target_type=str(row.target_type) if row.target_type else None,
            target_id=str(row.target_id) if row.target_id else None,
            status_code=int(row.status_code),
            outcome=str(row.outcome),
            client_host=str(row.client_host) if row.client_host else None,
            forwarded_for=str(row.forwarded_for) if row.forwarded_for else None,
            user_agent=str(row.user_agent) if row.user_agent else None,
            detail=row.detail,
            seq=getattr(row, 'seq', None),
            prev_hash=getattr(row, 'prev_hash', None),
            hash=getattr(row, 'hash', None),
        )


class AuditEventPage(BaseModel):
    """A page of events, newest first."""

    events: list[AuditEventView] = Field(default_factory=list)
    next_before: datetime | None = Field(
        default=None,
        description='Pass as `before` for the next page. Null when this was the last page.',
    )


class AuditChainBreak(BaseModel):
    """Where the chain first fails to verify, and how."""

    #: The `seq` expected at this point.
    seq: int
    #: The event found there; null when the trail ends early or the event is missing.
    event_id: str | None = None
    #: `missing` (a gap in `seq`), `relinked` (its `prev_hash` is not the hash before it) or `altered` (its hash
    #: does not match its columns).
    reason: str


class AuditChainReport(BaseModel):
    """The result of walking one trail's chain from its start (or its last checkpoint) to its head."""

    intact: bool
    #: Events checked.
    verified: int
    #: The `seq` the walk started from: 1, or the event after the last checkpoint.
    first_seq: int
    #: The last event that verified, and its hash; compare these with a copy kept elsewhere to notice a rewrite.
    head_seq: int | None = None
    head_hash: str | None = None
    #: The checkpoint the walk started from, when retention removed events.
    checkpoint_seq: int | None = None
    broken: AuditChainBreak | None = None
