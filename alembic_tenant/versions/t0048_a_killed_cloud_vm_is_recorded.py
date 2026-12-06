"""A killed cloud VM is recorded

`vm_killed_events`: each VM Fleet lost without saving it (its node agent
killed, out of memory or otherwise, or its VM process gone), once per event
id, with why and what its next start keeps (`docs/service-identity.md`
§12.6). The portal shows it on the workspace, the producer reads it with
`GET /v1/vm/events`.

The revision id names the change rather than a number, so it can be renumbered
when it is merged beside a branch that also took t0048.

Revision ID: t0048_vm_killed_events
Revises: t0047_prompt_cache_ttl
Create Date: 2026-12-06

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0048_vm_killed_events'
down_revision: Union[str, Sequence[str], None] = 't0047_prompt_cache_ttl'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'vm_killed_events',
        sa.Column('event_id', sa.Text(), nullable=False),
        sa.Column('producer_kind', sa.Text(), nullable=False),
        sa.Column('producer_id', sa.Text(), nullable=False),
        sa.Column('incarnation', sa.Text(), nullable=True),
        sa.Column('at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('reason', sa.Text(), nullable=False),
        sa.Column('oom', sa.Text(), nullable=True),
        sa.Column('exit_code', sa.Integer(), nullable=True),
        sa.Column('signal', sa.Integer(), nullable=True),
        sa.Column('next_start', sa.Text(), nullable=False),
        sa.Column('processes_lost', sa.Boolean(), nullable=False),
        sa.Column('node', sa.Text(), nullable=True),
        sa.Column('message', sa.Text(), nullable=True),
        sa.Column('recorded_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('event_id', name='pk_vm_killed_events'),
    )
    op.create_index(
        'ix_vm_killed_events_producer_at', 'vm_killed_events', ['producer_kind', 'producer_id', 'at'], unique=False
    )


def downgrade() -> None:
    op.drop_index('ix_vm_killed_events_producer_at', table_name='vm_killed_events')
    op.drop_table('vm_killed_events')
