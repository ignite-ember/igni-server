"""A person registers their phones, each with two attested signing keys

`devices`: a phone a person registered from igni mobile, how its
registration was attested, and when it was revoked. `device_keys`: its
quick and strong P-256 public keys, each under its RFC 7638 thumbprint,
which is the `kid` a signed decision names (docs/devices.md).

Revision ID: t0062_devices
Revises: t0061_vm_refused_wakes
Create Date: 2026-12-27

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0062_devices'
down_revision: Union[str, Sequence[str], None] = 't0061_vm_refused_wakes'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'devices',
        sa.Column('id', sa.Text(), nullable=False),
        sa.Column('user_id', sa.Text(), nullable=False),
        sa.Column('platform', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('attestation', sa.Text(), nullable=False),
        sa.Column('attested', sa.Boolean(), nullable=False),
        sa.Column('security_level', sa.Text(), nullable=False),
        sa.Column('app_attest_key_id', sa.Text(), nullable=True),
        sa.Column('app_attest_public_key', sa.Text(), nullable=True),
        sa.Column('created_at', sa.TIMESTAMP(timezone=True), nullable=False),
        sa.Column('revoked_at', sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column('revoked_by', sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint('id', name='pk_devices'),
    )
    op.create_index('ix_devices_user_active', 'devices', ['user_id'], postgresql_where=sa.text('revoked_at IS NULL'))
    op.create_table(
        'device_keys',
        sa.Column('device_id', sa.Text(), nullable=False),
        sa.Column('role', sa.Text(), nullable=False),
        sa.Column('kid', sa.Text(), nullable=False),
        sa.Column('x', sa.Text(), nullable=False),
        sa.Column('y', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(['device_id'], ['devices.id'], name='fk_device_keys_device', ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('device_id', 'role', name='pk_device_keys'),
        sa.UniqueConstraint('kid', name='uq_device_keys_kid'),
    )


def downgrade() -> None:
    op.drop_table('device_keys')
    op.drop_index('ix_devices_user_active', table_name='devices')
    op.drop_table('devices')
