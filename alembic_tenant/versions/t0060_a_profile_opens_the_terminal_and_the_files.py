"""A profile opens the terminal and the files

`vm_profiles.terminal` and `vm_profiles.files`: whether the people using a
workspace with this profile may open a terminal in it and browse its files.
igni enforces both in the workspace. The terminal starts off in a new profile
and stays on where people have it today: the organisation's default profile
and every profile a group has. Browsing the files stays on everywhere.

Revision ID: t0060_terminal_files
Revises: t0059_docker
Create Date: 2026-12-23

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0060_terminal_files'
down_revision: Union[str, Sequence[str], None] = 't0059_docker'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('vm_profiles', sa.Column('terminal', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.add_column('vm_profiles', sa.Column('files', sa.Boolean(), server_default=sa.text('true'), nullable=False))
    op.execute(
        'UPDATE vm_profiles SET terminal = true WHERE is_default '
        'OR id IN (SELECT vm_profile_id FROM org_groups WHERE vm_profile_id IS NOT NULL)'
    )


def downgrade() -> None:
    op.drop_column('vm_profiles', 'files')
    op.drop_column('vm_profiles', 'terminal')
