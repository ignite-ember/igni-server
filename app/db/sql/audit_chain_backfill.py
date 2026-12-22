"""Chaining a trail's existing events, once, in the migration that adds the chain (shared and per organisation).

Events are numbered in the order they happened (`occurred_at`, then `id`)
and each linked to the one before, from `GENESIS`. The append-only trigger
is lifted for the length of the backfill and put back before it returns.
"""

from __future__ import annotations

from types import SimpleNamespace

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.sql.audit_chain import AuditChain, GENESIS

#: Rows read and written per round trip.
BATCH = 5000

_COLUMNS = (
    'id, occurred_at, actor_user_id, actor_email, org_id, method, route, target_type, target_id, '
    'status_code, outcome, client_host, forwarded_for, user_agent, detail'
)


class AuditChainBackfill:
    """Numbers and hashes every event of one database's `audit_events`."""

    @staticmethod
    def upgrade(bind: Connection) -> None:
        """Add the chain columns, fill them in order, then make them required and unique."""
        bind.execute(sa.text('ALTER TABLE audit_events ADD COLUMN seq BIGINT'))
        bind.execute(sa.text('ALTER TABLE audit_events ADD COLUMN prev_hash TEXT'))
        bind.execute(sa.text('ALTER TABLE audit_events ADD COLUMN hash TEXT'))
        bind.execute(sa.text('ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update'))
        AuditChainBackfill._fill(bind)
        bind.execute(sa.text('ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update'))
        for column in ('seq', 'prev_hash', 'hash'):
            bind.execute(sa.text(f'ALTER TABLE audit_events ALTER COLUMN {column} SET NOT NULL'))
        bind.execute(sa.text('CREATE UNIQUE INDEX uq_audit_events_seq ON audit_events (seq)'))
        bind.execute(
            sa.text(
                'CREATE TABLE audit_checkpoints ('
                'seq BIGINT PRIMARY KEY, hash TEXT NOT NULL, removed BIGINT NOT NULL, '
                'recorded_at TIMESTAMPTZ NOT NULL DEFAULT now())'
            )
        )
        bind.execute(
            sa.text(
                'CREATE OR REPLACE FUNCTION audit_checkpoints_are_permanent() RETURNS trigger AS $$ '
                'BEGIN RAISE EXCEPTION \'audit_checkpoints is permanent: % is not permitted\', TG_OP; END; '
                '$$ LANGUAGE plpgsql'
            )
        )
        bind.execute(
            sa.text(
                'CREATE TRIGGER audit_checkpoints_no_change BEFORE UPDATE OR DELETE ON audit_checkpoints '
                'FOR EACH ROW EXECUTE FUNCTION audit_checkpoints_are_permanent()'
            )
        )

    @staticmethod
    def downgrade(bind: Connection) -> None:
        bind.execute(sa.text('DROP TABLE IF EXISTS audit_checkpoints'))
        bind.execute(sa.text('DROP FUNCTION IF EXISTS audit_checkpoints_are_permanent()'))
        bind.execute(sa.text('DROP INDEX IF EXISTS uq_audit_events_seq'))
        for column in ('hash', 'prev_hash', 'seq'):
            bind.execute(sa.text(f'ALTER TABLE audit_events DROP COLUMN IF EXISTS {column}'))

    @staticmethod
    def _fill(bind: Connection) -> None:
        seq, prev_hash = 0, GENESIS
        after: tuple | None = None
        while True:
            where = '' if after is None else 'WHERE (occurred_at, id) > (:at, :id) '
            params = {} if after is None else {'at': after[0], 'id': after[1]}
            # Constants only: the column list, the batch size and one of two fixed clauses.
            query = f'SELECT {_COLUMNS} FROM audit_events {where}ORDER BY occurred_at, id LIMIT {BATCH}'  # nosec B608
            rows = bind.execute(sa.text(query), params).fetchall()
            if not rows:
                return
            updates = []
            for row in rows:
                seq += 1
                event = SimpleNamespace(**row._mapping, seq=seq)
                digest = AuditChain.digest(event, prev_hash)
                updates.append({'id': row.id, 'seq': seq, 'prev': prev_hash, 'hash': digest})
                prev_hash = digest
            bind.execute(
                sa.text('UPDATE audit_events SET seq = :seq, prev_hash = :prev, hash = :hash WHERE id = :id'), updates
            )
            after = (rows[-1].occurred_at, rows[-1].id)
