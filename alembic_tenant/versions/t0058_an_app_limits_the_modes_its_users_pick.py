"""An app limits the modes its users pick

`org_apps.user_mode_limit` (an org admin's): the loosest permission mode
the people using the app may switch their session to — `default` (Ask),
`acceptEdits` or `bypassPermissions` (Auto). Strict and Plan, which are
stricter, stay open. Every app starts at `default`, so Auto is off until an
admin turns it on.

Revision ID: t0058_user_mode_limit
Revises: t0057_egress_hosts
Create Date: 2026-12-22

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0058_user_mode_limit'
down_revision: Union[str, Sequence[str], None] = 't0057_egress_hosts'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('org_apps', sa.Column('user_mode_limit', sa.Text(), nullable=False, server_default='default'))
    op.create_check_constraint(
        'ck_org_apps_user_mode_limit',
        'org_apps',
        "user_mode_limit IN ('default', 'acceptEdits', 'bypassPermissions')",
    )


def downgrade() -> None:
    op.drop_constraint('ck_org_apps_user_mode_limit', 'org_apps', type_='check')
    op.drop_column('org_apps', 'user_mode_limit')
