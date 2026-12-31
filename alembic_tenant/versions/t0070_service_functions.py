"""Functions a service uploads to an organisation

`service_functions` keeps each package; `service_function_rules` what an admin decided about a service's functions.
Triggers mark the service in `function_feed_marks` when either changes, or when the organisation approves the service or
takes that back, so the feed Fleet follows misses none (`docs/service-identity.md` §23).

Revision ID: t0070_service_functions
Revises: t0069_sealed_secrets
Create Date: 2026-12-31

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = 't0070_service_functions'
down_revision: Union[str, Sequence[str], None] = 't0069_sealed_secrets'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TRIGGERS = """
CREATE FUNCTION function_feed_on_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO function_feed_marks (client_id, n)
    VALUES (CASE WHEN TG_OP = 'DELETE' THEN OLD.client_id ELSE NEW.client_id END, 1)
    ON CONFLICT (client_id) DO UPDATE SET n = function_feed_marks.n + 1;
    RETURN NULL;
END $$;

CREATE TRIGGER function_feed_on_function AFTER INSERT OR DELETE OR UPDATE OF uploaded_at, removed_at
    ON service_functions FOR EACH ROW EXECUTE FUNCTION function_feed_on_change();
CREATE TRIGGER function_feed_on_rules AFTER INSERT OR DELETE OR UPDATE OF stopped
    ON service_function_rules FOR EACH ROW EXECUTE FUNCTION function_feed_on_change();
CREATE TRIGGER function_feed_on_approval AFTER INSERT OR DELETE OR UPDATE OF state
    ON organisation_extension_approvals FOR EACH ROW EXECUTE FUNCTION function_feed_on_change();
"""


def upgrade() -> None:
    op.create_table(
        'service_functions',
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('sha256', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('manifest', postgresql.JSONB(), nullable=False),
        sa.Column('content', sa.LargeBinary(), nullable=False),
        sa.Column('size', sa.BigInteger(), nullable=False),
        sa.Column('state', sa.Text(), nullable=False),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.Column('uploaded_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('removed_at', sa.TIMESTAMP(timezone=True), nullable=True),
        sa.CheckConstraint(
            "state IN ('uploaded', 'preparing', 'ready', 'failed')", name='ck_service_functions_state'
        ),
        sa.PrimaryKeyConstraint('client_id', 'sha256'),
    )
    op.create_table(
        'service_function_rules',
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('stopped', sa.Boolean(), server_default='false', nullable=False),
        sa.Column('addresses', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('updated_by', sa.Text(), nullable=True),
        sa.Column('updated_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.PrimaryKeyConstraint('client_id'),
    )
    op.create_table(
        'function_feed_marks',
        sa.Column('client_id', sa.Text(), nullable=False),
        sa.Column('n', sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint('client_id'),
    )
    op.execute(_TRIGGERS)


def downgrade() -> None:
    op.execute('DROP TRIGGER function_feed_on_approval ON organisation_extension_approvals')
    op.drop_table('service_function_rules')
    op.drop_table('service_functions')
    op.drop_table('function_feed_marks')
    op.execute('DROP FUNCTION function_feed_on_change()')
