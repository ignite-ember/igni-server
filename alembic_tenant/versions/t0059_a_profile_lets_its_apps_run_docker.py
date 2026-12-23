"""A profile lets its apps run Docker

`vm_profiles.docker`: whether an app's and a space's VM with this profile
runs the Docker daemon. Docker is root inside the VM, so it starts off; a
person's VM runs it whatever the profile says. A profile whose setup
script already sets up Docker keeps it on, so an app built on it keeps
working. Fleet 0.2.1 enforces it per VM.

Revision ID: t0059_docker
Revises: t0058_user_modes
Create Date: 2026-12-23

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0059_docker'
down_revision: Union[str, Sequence[str], None] = 't0058_user_modes'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('vm_profiles', sa.Column('docker', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.execute("UPDATE vm_profiles SET docker = true WHERE setup_script ILIKE '%docker%'")


def downgrade() -> None:
    op.drop_column('vm_profiles', 'docker')
