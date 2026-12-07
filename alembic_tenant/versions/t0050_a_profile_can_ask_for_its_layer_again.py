"""A profile can ask for its layer to be built again

`vm_profiles.layer_rebuild_at`: when someone last asked Fleet to build the
profile's layer again (the portal's Rebuild, or the profile saved while its
last build had failed). The producers feed carries it; the gateway builds a
layer that failed before then again. Null: never asked.

The revision id names the change rather than a number, so it can be renumbered
when it is merged beside a branch that also took t0050.

Revision ID: t0050_layer_rebuild
Revises: t0049_running_limits
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0050_layer_rebuild'
down_revision: Union[str, Sequence[str], None] = 't0049_running_limits'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('vm_profiles', sa.Column('layer_rebuild_at', sa.TIMESTAMP(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('vm_profiles', 'layer_rebuild_at')
