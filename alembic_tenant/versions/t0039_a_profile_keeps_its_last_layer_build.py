"""A profile keeps its last layer build

`vm_profile_builds`: the latest build the gateway reported for each
profile, replaced only by a report made later. A build refused for a
privileged path names the paths and their packages, for a super admin to
approve. `docs/service-identity.md` §12.5.

Revision ID: t0039
Revises: t0038
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = 't0039'
down_revision: Union[str, Sequence[str], None] = 't0038'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'vm_profile_builds',
        sa.Column('profile_id', sa.Text(), nullable=False),
        sa.Column('layer_id', sa.Text(), nullable=False),
        sa.Column('packages_version', sa.Text(), nullable=False),
        sa.Column('state', sa.Text(), nullable=False),
        sa.Column('at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('node', sa.Text(), nullable=True),
        sa.Column('refused', sa.Text(), nullable=True),
        sa.Column('dropped', postgresql.JSONB(), nullable=False),
        sa.Column('privileged_paths', postgresql.JSONB(), nullable=False),
        sa.Column('needs_privileged', postgresql.JSONB(), nullable=False),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.Column('received_at', sa.TIMESTAMP(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['profile_id'], ['vm_profiles.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('profile_id'),
    )


def downgrade() -> None:
    op.drop_table('vm_profile_builds')
