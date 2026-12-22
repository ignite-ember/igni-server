"""SecretUse model — a scheduled task or workflow in a cloud VM that names a secret it runs with.

igni in the VM reports, for its producer, every task and workflow that
limits its runs to named secrets (names only, never values), so the portal
can say which jobs use a secret before an admin replaces or removes it.
Each report replaces the producer's whole set.
"""

from datetime import datetime, timezone
from typing import Final, Literal
import uuid

from sqlalchemy import CheckConstraint, Column, Index, Text, TIMESTAMP, UniqueConstraint
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase

SCHEDULED_TASK: Final = 'scheduled_task'
WORKFLOW: Final = 'workflow'

SecretUseKind = Literal['scheduled_task', 'workflow']


class SecretUse(TenantBase):
    __tablename__ = 'secret_uses'
    __table_args__ = (
        UniqueConstraint('producer_kind', 'producer_id', 'use_kind', 'use_name', 'secret_name', name='uq_secret_uses'),
        CheckConstraint("use_kind IN ('scheduled_task', 'workflow')", name='ck_secret_uses_kind'),
        Index('idx_secret_uses_secret', 'secret_name'),
    )

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))
    #: `person`, `app` or `space`, and its id.
    producer_kind: Mapped[str] = Column(Text, nullable=False)
    producer_id: Mapped[str] = Column(Text, nullable=False)
    #: The app's name or the space's external id, as the token said when reported; empty for a person, who is named
    #: by their account when shown.
    producer_name: Mapped[str] = Column(Text, nullable=False)
    #: The app an app's or a space's VM belongs to; null for a person.
    app_id: Mapped[str | None] = Column(Text, nullable=True)
    use_kind: Mapped[SecretUseKind] = Column(Text, nullable=False)
    #: The task's or workflow's name in that VM.
    use_name: Mapped[str] = Column(Text, nullable=False)
    secret_name: Mapped[str] = Column(Text, nullable=False)
    reported_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
