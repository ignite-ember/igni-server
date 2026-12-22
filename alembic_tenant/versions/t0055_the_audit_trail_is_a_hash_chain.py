"""The organisation's audit trail is a hash chain

`audit_events.seq`, `prev_hash` and `hash`: each event numbered and linked
to the one before by SHA-256 (`app/db/sql/audit_chain.py`), the existing
events chained in the order they happened. `audit_checkpoints` keeps the
last hash retention removed, so what remains still verifies; its rows
cannot be changed or deleted.

Revision ID: t0055_audit_chain
Revises: t0054_layer_building
Create Date: 2026-12-22

"""

from typing import Sequence, Union

from alembic import op

from app.db.sql.audit_chain_backfill import AuditChainBackfill

revision: str = 't0055_audit_chain'
down_revision: Union[str, Sequence[str], None] = 't0054_layer_building'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    AuditChainBackfill.upgrade(op.get_bind())


def downgrade() -> None:
    AuditChainBackfill.downgrade(op.get_bind())
