"""An app chooses the modes its users may pick

`org_apps.user_modes` (an org admin's): the permission modes, besides Ask
(always open), the people using the app may switch their session to —
`dontAsk` (Strict), `plan`, `acceptEdits` and `bypassPermissions` (Auto).
Every app starts with Strict and Plan, so Accept edits and Auto are off
until an admin turns them on.

Revision ID: t0058_user_modes
Revises: t0057_egress_hosts
Create Date: 2026-12-23

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = 't0058_user_modes'
down_revision: Union[str, Sequence[str], None] = 't0057_egress_hosts'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'org_apps',
        sa.Column(
            'user_modes', postgresql.JSONB(), server_default=sa.text('\'["dontAsk", "plan"]\'::jsonb'), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_column('org_apps', 'user_modes')
