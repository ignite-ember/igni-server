"""Apps and profiles have running limits

`org_apps.max_running` and `org_apps.priority`, and `vm_profiles.max_running`:
how many of an app's (with its spaces) or a profile's workspaces may run at
once, and an app's priority while it waits for room. Null inherits the
organisation's. None of them is part of a producer's profile or its version,
so changing one re-provisions nothing (`docs/service-identity.md` §11.5).

Revision ID: t0049_running_limits
Revises: t0048_vm_killed_events
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0049_running_limits'
down_revision: Union[str, Sequence[str], None] = 't0048_vm_killed_events'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('org_apps', sa.Column('max_running', sa.Integer(), nullable=True))
    op.add_column('org_apps', sa.Column('priority', sa.SmallInteger(), nullable=True))
    op.add_column('vm_profiles', sa.Column('max_running', sa.Integer(), nullable=True))
    op.create_check_constraint('ck_org_apps_max_running', 'org_apps', 'max_running BETWEEN 1 AND 100000')
    op.create_check_constraint('ck_org_apps_priority', 'org_apps', 'priority BETWEEN 1 AND 9')
    op.create_check_constraint('ck_vm_profiles_max_running', 'vm_profiles', 'max_running BETWEEN 1 AND 100000')


def downgrade() -> None:
    op.drop_constraint('ck_vm_profiles_max_running', 'vm_profiles', type_='check')
    op.drop_constraint('ck_org_apps_priority', 'org_apps', type_='check')
    op.drop_constraint('ck_org_apps_max_running', 'org_apps', type_='check')
    op.drop_column('vm_profiles', 'max_running')
    op.drop_column('org_apps', 'priority')
    op.drop_column('org_apps', 'max_running')
