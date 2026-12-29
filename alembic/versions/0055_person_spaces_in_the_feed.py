"""A person's space is in the producers feed with its owner

`producer_feed.owner_user_id`: the person a space belongs to, beside
`owner_app_id` for an app's. The gateway hears it as the row's `owner`
(`{"kind": "person", "id": ...}`) and opens the space only for that person
(`docs/service-identity.md` §17.7).

Revision ID: 0055_person_spaces_feed
Revises: 0054_awake_enforced
Create Date: 2026-12-29

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0055_person_spaces_feed'
down_revision: Union[str, Sequence[str], None] = '0054_awake_enforced'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('producer_feed', sa.Column('owner_user_id', sa.Text(), nullable=True))
    op.create_index(
        'idx_producer_feed_owner_user',
        'producer_feed',
        ['owner_user_id'],
        postgresql_where=sa.text('owner_user_id IS NOT NULL'),
    )


def downgrade() -> None:
    op.drop_index(
        'idx_producer_feed_owner_user',
        table_name='producer_feed',
        postgresql_where=sa.text('owner_user_id IS NOT NULL'),
    )
    op.drop_column('producer_feed', 'owner_user_id')
