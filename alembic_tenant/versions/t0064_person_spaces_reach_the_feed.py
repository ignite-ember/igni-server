"""A group's listed profiles reach the feed

A person's further space runs on the profile they picked while their group
lists it, and on the group's own once it does not (§12.9, §17.6). So a
change to `org_group_vm_profiles` may change what a space's VM gets: it
marks every space for the feed to work out again (§11.3).

Revision ID: t0064_person_spaces_feed
Revises: t0063_person_spaces
Create Date: 2026-12-29

"""

from typing import Sequence, Union

from alembic import op

revision: str = 't0064_person_spaces_feed'
down_revision: Union[str, Sequence[str], None] = 't0063_person_spaces'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TRIGGER = """
CREATE FUNCTION producer_feed_on_space_profiles() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM producer_feed_mark('space', '*');
    RETURN NULL;
END $$;

CREATE TRIGGER producer_feed_on_space_profiles AFTER INSERT OR UPDATE OR DELETE ON org_group_vm_profiles
    FOR EACH STATEMENT EXECUTE FUNCTION producer_feed_on_space_profiles();
"""


def upgrade() -> None:
    op.execute(_TRIGGER)


def downgrade() -> None:
    op.execute(
        'DROP TRIGGER producer_feed_on_space_profiles ON org_group_vm_profiles; '
        'DROP FUNCTION producer_feed_on_space_profiles();'
    )
