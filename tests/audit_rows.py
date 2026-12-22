"""Audit events written straight to a database by a test, linked into the trail's hash chain like `record()` does."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from types import SimpleNamespace
from typing import Any
import uuid

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql.audit_chain import AuditChain, GENESIS

_FIELDS = (
    'id',
    'occurred_at',
    'actor_user_id',
    'actor_email',
    'org_id',
    'method',
    'route',
    'target_type',
    'target_id',
    'status_code',
    'outcome',
    'client_host',
    'forwarded_for',
    'user_agent',
    'detail',
)
_HEAD = 'SELECT seq, hash FROM audit_events ORDER BY seq DESC LIMIT 1'
_CUT = 'SELECT seq, hash FROM audit_checkpoints ORDER BY seq DESC LIMIT 1'
_INSERT = text(
    f'INSERT INTO audit_events ({", ".join(_FIELDS)}, seq, prev_hash, hash) '
    f'VALUES ({", ".join(":" + f for f in _FIELDS if f != "detail")}, CAST(:detail AS jsonb), :seq, :prev_hash, :hash)'
)


def _event(fields: dict[str, Any]) -> SimpleNamespace:
    values: dict[str, Any] = {name: None for name in _FIELDS}
    values.update(id=str(uuid.uuid4()), occurred_at=datetime.now(timezone.utc), status_code=200, outcome='success')
    values.update(fields)
    return SimpleNamespace(**values)


def _linked(event: SimpleNamespace, head: Any) -> dict[str, Any]:
    seq, prev_hash = (int(head.seq), str(head.hash)) if head is not None else (0, GENESIS)
    event.seq = seq + 1
    event.prev_hash = prev_hash
    event.hash = AuditChain.digest(event, prev_hash)
    params = dict(vars(event))
    params['detail'] = None if event.detail is None else json.dumps(event.detail)
    return params


def insert_audit_event(conn: Connection, **fields: Any) -> str:
    """Insert one event at the head of this database's trail; its id."""
    head = conn.execute(text(_HEAD)).first() or conn.execute(text(_CUT)).first()
    params = _linked(_event(fields), head)
    conn.execute(_INSERT, params)
    return str(params['id'])


async def add_audit_event(session: AsyncSession, **fields: Any) -> str:
    """The same, on an async session."""
    head = (await session.execute(text(_HEAD))).first() or (await session.execute(text(_CUT))).first()
    params = _linked(_event(fields), head)
    await session.execute(_INSERT, params)
    return str(params['id'])


def _link_on_insert(_mapper: Any, connection: Connection, target: Any) -> None:
    """An ORM-built event a test adds without a chain gets one, at the head of its database's trail."""
    if target.hash is not None:
        return
    head = connection.execute(text(_HEAD)).first() or connection.execute(text(_CUT)).first()
    seq, prev_hash = (int(head.seq), str(head.hash)) if head is not None else (0, GENESIS)
    # Several events in one flush are inserted after all of them are linked: chain them to each other.
    pending = connection.info.get('audit_head')
    if pending is not None and pending[0] is connection.get_transaction() and pending[1] > seq:
        seq, prev_hash = pending[1], pending[2]
    if target.id is None:
        target.id = str(uuid.uuid4())
    if target.occurred_at is None:
        target.occurred_at = datetime.now(timezone.utc)
    target.detail = AuditChain.detail(target.detail)
    target.seq = seq + 1
    target.prev_hash = prev_hash
    target.hash = AuditChain.digest(target, prev_hash)
    connection.info['audit_head'] = (connection.get_transaction(), target.seq, target.hash)


def chain_orm_inserts() -> None:
    """Link every audit event a test inserts through the ORM, as `record()` does."""
    from sqlalchemy import event

    from app.db.sql.models.audit_event import AuditEvent, DeploymentAuditEvent

    for model in (AuditEvent, DeploymentAuditEvent):
        if not event.contains(model, 'before_insert', _link_on_insert):
            event.listen(model, 'before_insert', _link_on_insert)
