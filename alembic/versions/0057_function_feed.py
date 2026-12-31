"""The feed of functions Fleet follows

`function_feed` holds each function of every organisation as the feed last listed it. A change to a service's
registration or extension marks it in `function_feed_marks`: a service the server withdraws, or whose extension no longer
asks for functions, runs none anywhere (`docs/service-identity.md` §23).

Revision ID: 0057_function_feed
Revises: 0056_spaces_meet_approvals
Create Date: 2026-12-31

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0057_function_feed'
down_revision: Union[str, Sequence[str], None] = '0056_spaces_meet_approvals'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TRIGGERS = """
CREATE FUNCTION function_feed_on_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO function_feed_marks (client_id, n)
    VALUES (CASE WHEN TG_OP = 'DELETE' THEN OLD.client_id ELSE NEW.client_id END, 1)
    ON CONFLICT (client_id) DO UPDATE SET n = function_feed_marks.n + 1;
    PERFORM pg_notify('igni_producer_feed', '');
    RETURN NULL;
END $$;

CREATE TRIGGER function_feed_on_client AFTER DELETE OR UPDATE OF state
    ON registered_clients FOR EACH ROW EXECUTE FUNCTION function_feed_on_change();
CREATE TRIGGER function_feed_on_extension AFTER INSERT OR DELETE OR UPDATE OF impact, stage
    ON service_extensions FOR EACH ROW EXECUTE FUNCTION function_feed_on_change();
"""


def upgrade() -> None:
    op.execute('CREATE SEQUENCE function_feed_seq')
    op.create_table(
        'function_feed',
        sa.Column('org_id', sa.Text(), nullable=False),
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('sha256', sa.Text(), nullable=False),
        sa.Column('seq', sa.BigInteger(), nullable=False),
        sa.Column('active', sa.Boolean(), nullable=False),
        sa.Column('removed', sa.Boolean(), nullable=False),
        sa.Column('uploaded_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('changed_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('org_id', 'client_id', 'sha256', name='pk_function_feed'),
    )
    op.create_index('uq_function_feed_seq', 'function_feed', ['seq'], unique=True)
    op.create_table(
        'function_feed_marks',
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('n', sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint('client_id'),
    )
    op.execute(_TRIGGERS)


def downgrade() -> None:
    op.execute('DROP TRIGGER function_feed_on_client ON registered_clients')
    op.execute('DROP TRIGGER function_feed_on_extension ON service_extensions')
    op.execute('DROP FUNCTION function_feed_on_change()')
    op.drop_table('function_feed_marks')
    op.drop_table('function_feed')
    op.execute('DROP SEQUENCE function_feed_seq')
