"""A person's named secrets

`named_secrets` takes a fifth scope, `person`, whose `scope_id` is the
person's user id: secrets only that person's own cloud VM gets. A
downgrade deletes them, since the narrower constraint cannot hold them.

Revision ID: t0042
Revises: t0041
Create Date: 2026-12-04

"""

from typing import Sequence, Union

from alembic import op

revision: str = 't0042'
down_revision: Union[str, Sequence[str], None] = 't0041'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint('ck_named_secrets_scope', 'named_secrets', type_='check')
    op.create_check_constraint(
        'ck_named_secrets_scope', 'named_secrets', "scope IN ('group', 'app', 'profile', 'space', 'person')"
    )


def downgrade() -> None:
    op.execute("DELETE FROM named_secrets WHERE scope = 'person'")
    op.drop_constraint('ck_named_secrets_scope', 'named_secrets', type_='check')
    op.create_check_constraint(
        'ck_named_secrets_scope', 'named_secrets', "scope IN ('group', 'app', 'profile', 'space')"
    )
