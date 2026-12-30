"""Which of a person's further spaces raised a DocChain ask, in the organisation's own database.

DocChain's watch event names an ask by its document and slug, and the people to tell, never where it was raised
(`docs/docchain-decisions.md`). igni in a person's further space records each ask it publishes here, with the space's
own session, so a decision on it wakes that space rather than the person's default VM or desktop. The space's owner is
read from `app_spaces` when a decision comes, never kept here. An ask waits at most 30 days (the most a group's
`ttl_seconds` allows), so a row older than 31 is no use and is cleared as new ones come; a space that goes takes its
rows with it.
"""

from datetime import datetime, timezone

from sqlalchemy import Column, func, Index, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class DocChainAskSpace(TenantBase):
    __tablename__ = 'docchain_ask_spaces'
    __table_args__ = (
        Index('idx_docchain_ask_spaces_space', 'space_id'),
        Index('idx_docchain_ask_spaces_recorded_at', 'recorded_at'),
    )

    #: The ask's document's slug in DocChain, as the watch event names it.
    slug: Mapped[str] = Column(Text, primary_key=True)
    #: The further space (`app_spaces.id`) whose igni published it.
    space_id: Mapped[str] = Column(Text, nullable=False)
    recorded_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )
