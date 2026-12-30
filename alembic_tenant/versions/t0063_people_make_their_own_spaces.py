"""People make, rename and delete their own spaces

A space was an app's: one end user of the app (`app_id`, `external_id`).
Now a person may own one too (`owner_user_id`), with a name unique to
them whatever its case, the VM profile they picked from their group's
list (`vm_profile_id`; null on their default space, which runs on the
group's own) and when it was last used. Their default space is the VM
they always had: one row with `is_default`, at most one per person, whose
producer stays `person:<id>`. A row has exactly one owner, the app or
the person (`docs/service-identity.md` §17.6).

Revision ID: t0063_person_spaces
Revises: t0062_space_profiles
Create Date: 2026-12-29

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0063_person_spaces'
down_revision: Union[str, Sequence[str], None] = 't0062_space_profiles'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_ONE_OWNER = (
    '(app_id IS NOT NULL AND external_id IS NOT NULL AND owner_user_id IS NULL AND name IS NULL '
    'AND vm_profile_id IS NULL AND NOT is_default) '
    'OR (app_id IS NULL AND external_id IS NULL AND owner_user_id IS NOT NULL AND name IS NOT NULL)'
)


def upgrade() -> None:
    op.alter_column('app_spaces', 'app_id', existing_type=sa.Text(), nullable=True)
    op.alter_column('app_spaces', 'external_id', existing_type=sa.Text(), nullable=True)
    op.add_column('app_spaces', sa.Column('owner_user_id', sa.Text(), nullable=True))
    op.add_column('app_spaces', sa.Column('name', sa.Text(), nullable=True))
    op.add_column('app_spaces', sa.Column('vm_profile_id', sa.Text(), nullable=True))
    op.add_column('app_spaces', sa.Column('is_default', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.add_column('app_spaces', sa.Column('last_used_at', sa.TIMESTAMP(timezone=True), nullable=True))
    op.create_foreign_key(
        'fk_app_spaces_vm_profile', 'app_spaces', 'vm_profiles', ['vm_profile_id'], ['id'], ondelete='SET NULL'
    )
    op.create_check_constraint('ck_app_spaces_one_owner', 'app_spaces', _ONE_OWNER)
    op.create_check_constraint(
        'ck_app_spaces_default_on_group_profile', 'app_spaces', 'NOT is_default OR vm_profile_id IS NULL'
    )
    op.create_check_constraint('ck_app_spaces_name_length', 'app_spaces', 'char_length(name) BETWEEN 1 AND 64')
    op.create_index(
        'uq_app_spaces_owner_name',
        'app_spaces',
        [sa.literal_column('owner_user_id'), sa.literal_column('lower(name)')],
        unique=True,
        postgresql_where=sa.text('owner_user_id IS NOT NULL'),
    )
    op.create_index(
        'uq_app_spaces_owner_default',
        'app_spaces',
        ['owner_user_id'],
        unique=True,
        postgresql_where=sa.text('is_default'),
    )
    op.create_index('idx_app_spaces_vm_profile', 'app_spaces', ['vm_profile_id'])


def downgrade() -> None:
    # A person's spaces have no app to belong to: they go, as they would with their owner.
    op.execute('DELETE FROM app_spaces WHERE owner_user_id IS NOT NULL')
    op.drop_index('idx_app_spaces_vm_profile', table_name='app_spaces')
    op.drop_index('uq_app_spaces_owner_default', table_name='app_spaces', postgresql_where=sa.text('is_default'))
    op.drop_index('uq_app_spaces_owner_name', table_name='app_spaces')
    op.drop_constraint('ck_app_spaces_name_length', 'app_spaces', type_='check')
    op.drop_constraint('ck_app_spaces_default_on_group_profile', 'app_spaces', type_='check')
    op.drop_constraint('ck_app_spaces_one_owner', 'app_spaces', type_='check')
    op.drop_constraint('fk_app_spaces_vm_profile', 'app_spaces', type_='foreignkey')
    for column in ('last_used_at', 'is_default', 'vm_profile_id', 'name', 'owner_user_id'):
        op.drop_column('app_spaces', column)
    op.alter_column('app_spaces', 'external_id', existing_type=sa.Text(), nullable=False)
    op.alter_column('app_spaces', 'app_id', existing_type=sa.Text(), nullable=False)
