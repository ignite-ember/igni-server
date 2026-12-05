"""Chat usage log — one row per /chat/completions request."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import Column, DateTime, Float, func, Index, Integer, String, Text, text
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class ChatUsage(TenantBase):
    __tablename__ = 'chat_usage'

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = Column(String(255), nullable=False)
    org_id: Mapped[str | None] = Column(String(255), nullable=True)
    #: For an app's or a space's VM (`user_id` is `app:<id>` / `space:<id>`):
    #: the app — its own id, or the space's — so an app's whole use sums.
    app_id: Mapped[str | None] = Column(String(255), nullable=True)
    model: Mapped[str] = Column(String(255), nullable=False)
    # The backend that answered, and its kind (``BackendKind``): a cloud's
    # usage is billed by the cloud, a GPU node's is not. Null before t0030.
    backend_id: Mapped[str | None] = Column(String(255), nullable=True)
    kind: Mapped[str | None] = Column(String(64), nullable=True)
    #: Whether that connection was shared or the organisation's own (``ConnectionScope``). Null before t0036.
    backend_scope: Mapped[str | None] = Column(String(32), nullable=True)
    # How much of ``input_tokens`` the prompt cache read and wrote, where
    # the backend reports it: Claude's Messages API both, an OpenAI-style
    # API the read (``prompt_tokens_details.cached_tokens``). Null otherwise.
    cache_read_tokens: Mapped[int | None] = Column(Integer, nullable=True)
    cache_write_tokens: Mapped[int | None] = Column(Integer, nullable=True)
    input_tokens: Mapped[int] = Column(Integer, nullable=False, default=0, server_default=text('0'))
    output_tokens: Mapped[int] = Column(Integer, nullable=False, default=0, server_default=text('0'))
    # How much of ``output_tokens`` was thinking, where the backend reports
    # it (OpenAI's and Vertex AI's OpenAI-compatible APIs, vLLM with a
    # reasoning parser). Null otherwise, and before t0034.
    reasoning_tokens: Mapped[int | None] = Column(Integer, nullable=True)
    # What a ``vertex_openai`` row written before t0034 recorded as output,
    # before t0035 added its thinking back. Null on every other row; the
    # application never writes it.
    output_tokens_reported: Mapped[int | None] = Column(Integer, nullable=True)
    total_tokens: Mapped[int] = Column(Integer, nullable=False, default=0, server_default=text('0'))
    duration: Mapped[float | None] = Column(Float, nullable=True)
    stream: Mapped[int] = Column(Integer, nullable=False, default=0, server_default=text('0'))  # 0=non-stream, 1=stream
    created_at: Mapped[datetime] = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
    )

    __table_args__ = (
        Index('ix_chat_usage_user_created', 'user_id', 'created_at'),
        Index('ix_chat_usage_org_created', 'org_id', 'created_at'),
    )
