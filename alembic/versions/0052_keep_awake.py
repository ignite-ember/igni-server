"""The feed carries a keep-awake window

`producer_feed.keep_awake_until`: until when the producer's VM is held
awake — the node agent does not pause or suspend it before then. Null: no
window. Set by an app or an org admin, never derived; the feed carries
it to the gateway (`docs/service-identity.md` §11.3).

Revision ID: 0052_keep_awake
Revises: 0051_layer_rebuild
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0052_keep_awake'
down_revision: Union[str, Sequence[str], None] = '0051_layer_rebuild'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('producer_feed', sa.Column('keep_awake_until', sa.TIMESTAMP(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('producer_feed', 'keep_awake_until')
