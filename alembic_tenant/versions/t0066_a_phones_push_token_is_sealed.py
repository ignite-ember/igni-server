"""A phone's push token is sealed

`devices.push_token` now holds the token sealed, as igni server's other
credentials at rest are (`encrypt_secret_async`; `tools/rotate_secret_key.py`
walks it). A token stored before then is plain text: it is dropped, with
the rest of where the relay reached that phone, and the phone gives its
token again the next time igni runs (docs/devices.md, "Pushes").

Revision ID: t0066_push_token_sealed
Revises: t0065_device_push
Create Date: 2026-12-29

"""

from typing import Sequence, Union

from alembic import op

revision: str = 't0066_push_token_sealed'
down_revision: Union[str, Sequence[str], None] = 't0065_device_push'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        'UPDATE devices SET push_provider = NULL, push_token = NULL, push_environment = NULL, '
        'push_token_at = NULL WHERE push_token IS NOT NULL'
    )


def downgrade() -> None:
    # Nothing to put back: a dropped token is given again by its phone.
    pass
