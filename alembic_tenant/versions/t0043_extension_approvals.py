"""Each organisation's approvals of extensions, in its own database

`organisation_extension_approvals` moves here from the shared plane: one row
per extension this organisation decided on, `approved` or `revoked`. Shared
migration 0046 copies the existing rows into every active organisation's
database before it drops the shared table, creating this table there first
if this revision has not run yet — hence `IF NOT EXISTS`.

The revision id names the change rather than a number, so it can be renumbered
when it is merged beside a branch that also took t0043.

Revision ID: t0043_ext_approvals
Revises: t0042
Create Date: 2026-12-04

"""

from typing import Sequence, Union

from alembic import op

revision: str = 't0043_ext_approvals'
down_revision: Union[str, Sequence[str], None] = 't0042'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        'CREATE TABLE IF NOT EXISTS organisation_extension_approvals ('
        'client_id TEXT NOT NULL PRIMARY KEY, '
        'state TEXT NOT NULL, '
        'decided_at TIMESTAMP WITH TIME ZONE NOT NULL, '
        'decided_by_user_id TEXT, '
        "CONSTRAINT ck_organisation_extension_approvals_state CHECK (state IN ('approved', 'revoked')))"
    )


def downgrade() -> None:
    op.drop_table('organisation_extension_approvals')
