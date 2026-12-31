"""Functions a service uploaded to an organisation, and what its admin decided about them.

In the organisation's own database, so two organisations with the same
service share nothing. `function_feed_marks` names the services whose
functions changed: triggers write it in the transaction that changed them, and
the feed Fleet follows takes it from there (`app.services.functions.function_feed`).
"""

from datetime import datetime, timezone
from typing import Final, Literal

from sqlalchemy import BigInteger, Boolean, CheckConstraint, Column, func, LargeBinary, Text, TIMESTAMP
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase

FunctionState = Literal['uploaded', 'preparing', 'ready', 'failed']

UPLOADED: Final = 'uploaded'
FAILED: Final = 'failed'


class ServiceFunction(TenantBase):
    """One package of one service. Its hash is its identity."""

    __tablename__ = 'service_functions'
    __table_args__ = (
        CheckConstraint("state IN ('uploaded', 'preparing', 'ready', 'failed')", name='ck_service_functions_state'),
    )

    client_id: Mapped[str] = Column(Text, primary_key=True)
    #: Hex SHA-256 of `content`.
    sha256: Mapped[str] = Column(Text, primary_key=True)
    name: Mapped[str] = Column(Text, nullable=False)
    #: `function.json`, as checked on upload.
    manifest: Mapped[dict[str, object]] = Column(JSONB, nullable=False)
    content: Mapped[bytes] = Column(LargeBinary, nullable=False)
    size: Mapped[int] = Column(BigInteger, nullable=False)
    state: Mapped[FunctionState] = Column(Text, nullable=False, default=UPLOADED)
    #: Why Fleet could not prepare it, when `state` is `failed`.
    reason: Mapped[str | None] = Column(Text, nullable=True)
    #: A new time asks Fleet to prepare it again.
    uploaded_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    #: Deleted: no new call. The row goes once calls that began before have ended.
    removed_at: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)


class ServiceFunctionRules(TenantBase):
    """What an organisation's admin decided about all functions of one service."""

    __tablename__ = 'service_function_rules'

    client_id: Mapped[str] = Column(Text, primary_key=True)
    #: None of its functions runs.
    stopped: Mapped[bool] = Column(Boolean, nullable=False, default=False, server_default='false')
    #: Systems its functions may reach though no secret names them, each `{"host", "port"}`.
    addresses: Mapped[list[dict[str, object]]] = Column(JSONB, nullable=False, default=list, server_default='[]')
    updated_by: Mapped[str | None] = Column(Text, nullable=True)
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )


class TenantFunctionFeedMark(TenantBase):
    """A service whose functions here changed since the feed last looked; `n` counts the changes."""

    __tablename__ = 'function_feed_marks'

    client_id: Mapped[str] = Column(Text, primary_key=True)
    n: Mapped[int] = Column(BigInteger, nullable=False)
