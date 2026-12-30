"""Joins the two chains: a person's spaces (0055_person_spaces_feed) and DocChain's decisions (0055_docchain_decisions)."""

from typing import Sequence, Union

revision: str = '0056_spaces_meet_approvals'
down_revision: Union[str, Sequence[str], None] = ('0055_docchain_decisions', '0055_person_spaces_feed')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
