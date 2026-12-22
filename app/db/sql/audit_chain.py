"""The audit trail's hash chain: how one event's hash is made from its columns and the hash before it.

Version 1 of the encoding is frozen: the migration that chained the existing
trails and every verification since compute it the same way. A change is a
new version, never an edit.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from typing import Any

#: The hash before the first event of a trail that never had any removed.
GENESIS = '0' * 64
#: Prefixed to every encoding, so a later version can never collide with this one.
VERSION = 'igni-audit-v1'


class AuditChain:
    """The canonical encoding of one audit event and its SHA-256 link to the one before."""

    @staticmethod
    def detail(detail: Any) -> Any:
        """The detail as the database gives it back: JSON round-tripped, so keys are strings."""
        return None if detail is None else json.loads(json.dumps(detail))

    @staticmethod
    def instant(occurred_at: datetime) -> str:
        """The time in UTC to the microsecond, as Postgres keeps it."""
        return occurred_at.astimezone(timezone.utc).isoformat(timespec='microseconds')

    @classmethod
    def link(cls, rows: list[Any], *, after_seq: int = 0, after_hash: str = GENESIS) -> list[Any]:
        """Chain `rows`, in order, after the event (`after_seq`, `after_hash`); the same rows, numbered and hashed."""
        seq, prev_hash = after_seq, after_hash
        for row in rows:
            seq += 1
            row.seq = seq
            row.prev_hash = prev_hash
            row.detail = cls.detail(row.detail)
            row.hash = cls.digest(row, prev_hash)
            prev_hash = row.hash
        return rows

    @classmethod
    def digest(cls, row: Any, prev_hash: str) -> str:
        """The hash of `row` (any object with the audit columns and `seq`) chained to `prev_hash`."""
        encoded = json.dumps(
            [
                VERSION,
                row.seq,
                row.id,
                cls.instant(row.occurred_at),
                row.actor_user_id,
                row.actor_email,
                row.org_id,
                row.method,
                row.route,
                row.target_type,
                row.target_id,
                row.status_code,
                row.outcome,
                row.client_host,
                row.forwarded_for,
                row.user_agent,
                cls.detail(row.detail),
                prev_hash,
            ],
            sort_keys=True,
            separators=(',', ':'),
            ensure_ascii=False,
        )
        return hashlib.sha256(encoded.encode('utf-8')).hexdigest()
