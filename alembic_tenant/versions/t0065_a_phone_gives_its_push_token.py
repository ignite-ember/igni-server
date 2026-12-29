"""A phone gives its push token, for igni's push relay

`devices.push_provider`, `push_token`, `push_environment` and
`push_token_at`: where igni's push relay reaches the phone, which the phone
sends with `PUT /v1/me/devices/{id}/push` while the deployment sends
approval pushes (docs/devices.md, "Pushes"). Empty for every phone until it
sends one.

Revision ID: t0065_device_push
Revises: t0064_devices
Create Date: 2026-12-29

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0065_device_push'
down_revision: Union[str, Sequence[str], None] = 't0064_devices'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('devices', sa.Column('push_provider', sa.Text(), nullable=True))
    op.add_column('devices', sa.Column('push_token', sa.Text(), nullable=True))
    op.add_column('devices', sa.Column('push_environment', sa.Text(), nullable=True))
    op.add_column('devices', sa.Column('push_token_at', sa.TIMESTAMP(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('devices', 'push_token_at')
    op.drop_column('devices', 'push_environment')
    op.drop_column('devices', 'push_token')
    op.drop_column('devices', 'push_provider')
