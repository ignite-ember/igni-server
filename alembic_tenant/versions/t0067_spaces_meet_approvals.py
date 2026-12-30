"""Joins the two chains: a person's spaces (t0064_person_spaces_feed) and the approvals stack (t0066_push_token_sealed)."""

from typing import Sequence, Union

revision: str = 't0067_spaces_meet_approvals'
down_revision: Union[str, Sequence[str], None] = ('t0064_person_spaces_feed', 't0066_push_token_sealed')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
