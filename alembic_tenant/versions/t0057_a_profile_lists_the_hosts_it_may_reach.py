"""A profile lists the hosts it may reach

`vm_profiles.egress_hosts`: with `internet`, the only host names (and
ports) the profile's VMs reach on the internet, `[{"host", "ports"}]`;
empty, as every profile starts, is the whole internet as before. Fleet
0.1.23 enforces it per VM by name.

Revision ID: t0057_egress_hosts
Revises: t0056_secret_uses
Create Date: 2026-12-22

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = 't0057_egress_hosts'
down_revision: Union[str, Sequence[str], None] = 't0056_secret_uses'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'vm_profiles',
        sa.Column('egress_hosts', postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column('vm_profiles', 'egress_hosts')
