"""An app may be in a group

`org_apps.group_id` is the group an org admin put the app in; null is
none, what every app was before. While it is set, the app gets the
group's pack, extensions, VM profile and model in place of its own
(`docs/service-identity.md` §11). Deleting the group sets it back to null.

The feed's group trigger now marks every app and space too, so a group's
profile or mode change reaches the apps in it at once.

Revision ID: t0037
Revises: t0036
Create Date: 2026-12-02

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = 't0037'
down_revision: Union[str, Sequence[str], None] = 't0036'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_FUNCTION = """
CREATE OR REPLACE FUNCTION producer_feed_on_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM producer_feed_mark('person', '*');
{apps}    RETURN NULL;
END $$;
"""

_APPS = """    PERFORM producer_feed_mark('app', '*');
    PERFORM producer_feed_mark('space', '*');
"""


def upgrade() -> None:
    op.add_column('org_apps', sa.Column('group_id', sa.Text(), nullable=True))
    op.create_foreign_key('org_apps_group_id_fkey', 'org_apps', 'org_groups', ['group_id'], ['id'], ondelete='SET NULL')
    op.execute(_FUNCTION.format(apps=_APPS))


def downgrade() -> None:
    op.execute(_FUNCTION.format(apps=''))
    op.drop_constraint('org_apps_group_id_fkey', 'org_apps', type_='foreignkey')
    op.drop_column('org_apps', 'group_id')
