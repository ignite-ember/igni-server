"""A group can allow igni's unchecked mode

`org_groups.allow_unchecked`: the org admin lets the group's people run
igni with no checks at all. False for every group, new and existing.

Revision ID: t0053_allow_unchecked
Revises: t0052_keep_awake_max
Create Date: 2026-12-09

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0053_allow_unchecked'
down_revision: Union[str, Sequence[str], None] = 't0052_keep_awake_max'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'org_groups', sa.Column('allow_unchecked', sa.Boolean(), nullable=False, server_default=sa.text('false'))
    )


def downgrade() -> None:
    op.drop_column('org_groups', 'allow_unchecked')
