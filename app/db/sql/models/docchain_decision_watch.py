"""The watch igni server keeps in each organisation's DocChain, to hear of its agents' asks being decided.

One row an organisation (`docs/docchain-decisions.md`). DocChain's webhook names only the watch, so the row is found
by it, on the shared plane: which organisation the call is for, and the secret its signature is checked with.
"""

from datetime import datetime, timezone

from sqlalchemy import Column, ForeignKey, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class DocChainDecisionWatch(Base):
    __tablename__ = 'docchain_decision_watches'

    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
    #: The watch's id in that organisation's DocChain: what its webhook calls name.
    watch_id: Mapped[str] = Column(Text, nullable=False, unique=True)
    #: The registered client of the DocChain service the watch is kept in.
    client_id: Mapped[str] = Column(Text, nullable=False)
    #: The webhook's signing secret, as DocChain gave it once, sealed (`app.services.secrets.cipher`).
    secret_sealed: Mapped[str] = Column(Text, nullable=False, info={'encrypted': True})
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
