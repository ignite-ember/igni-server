"""A layer build can be running

`vm_profile_builds.started_at` and `vm_profile_builds.step`: when a build
that has not finished yet started, and the step it is in (`apt update`,
`apt install`, `pip`, `npm`, `setup script`). The gateway reports a build
while it runs, so the portal can say "Building… started 10:41 (apt
install)" instead of the previous result.

Revision ID: t0054_layer_building
Revises: t0053_allow_unchecked
Create Date: 2026-12-09

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0054_layer_building'
down_revision: Union[str, Sequence[str], None] = 't0053_allow_unchecked'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('vm_profile_builds', sa.Column('started_at', sa.TIMESTAMP(timezone=True), nullable=True))
    op.add_column('vm_profile_builds', sa.Column('step', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('vm_profile_builds', 'step')
    op.drop_column('vm_profile_builds', 'started_at')
