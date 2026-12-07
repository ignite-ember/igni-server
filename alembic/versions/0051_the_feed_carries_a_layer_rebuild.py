"""The producers feed carries a layer rebuild

`producer_feed.layer_rebuild_at`: the producer's profile's `layer_rebuild_at`
as the feed last reported it. A newer one lists the producer again, so the
gateway hears of the request (`docs/service-identity.md` §11.3, §12.5).

Revision ID: 0051_layer_rebuild
Revises: 0050
Create Date: 2026-12-07

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = '0051_layer_rebuild'
down_revision: Union[str, Sequence[str], None] = '0050'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('producer_feed', sa.Column('layer_rebuild_at', sa.TIMESTAMP(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('producer_feed', 'layer_rebuild_at')
