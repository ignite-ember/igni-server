"""InferenceNode — a model connection of one organisation, in that organisation's own database.

Every connection added in the portal belongs to one organisation, with its
credentials, its models and their settings, and its defaults: nothing is
shared, and the same provider account used by two organisations is two
connections. Keeping them in the tenant plane means a session opened for
one organisation cannot reach another's connections even by a query that
forgot to filter (0048 moved them out of the shared plane).

## Why this is a table and not another expiring key

Registered nodes live in Redis with a heartbeat TTL, because a node that
stops checking in is a node that has gone away. Nothing heartbeats on
behalf of a node somebody typed into a form, so the row is permanent and
reachability is answered separately by probing the node.

The credentials are encrypted under ``SECRET_ENCRYPTION_KEY`` (F150), so
a backup or a read-only SQL session does not carry a working credential.
"""

from datetime import datetime, timezone
from typing import Any
import uuid

from sqlalchemy import Boolean, Column, func, Integer, Text, text, TIMESTAMP, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class InferenceNode(TenantBase):
    __tablename__ = 'inference_nodes'
    __table_args__ = (
        # Ids namespace Redis keys for the concurrency gauge, so two
        # nodes sharing one would each appear half as loaded as they are.
        UniqueConstraint('node_id', name='uq_inference_nodes_node_id'),
    )

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))

    # The routing identifier, matching what a registered node would send
    # as ``id``. Distinct from the surrogate primary key so an admin can
    # rename nothing and the key stays stable.
    node_id: Mapped[str] = Column(Text, nullable=False)
    #: What the admin called the connection; None on a row added before names (0040), which shows its id.
    name: Mapped[str | None] = Column(Text, nullable=True)

    base_url: Mapped[str] = Column(Text, nullable=False)
    # Every id this node answers to: the base model, plus one entry per
    # LoRA adapter it was started with. JSONB because a model id is
    # arbitrary text and an adapter can be named anything, commas
    # included.
    models: Mapped[Any] = Column(JSONB, nullable=False)
    #: The node's proxy key, Fernet-encrypted (``encrypt_secret``);
    #: ``InferenceNodeDB`` encrypts on write and decrypts only to route.
    #: Never returned by the API. `info['encrypted']` puts it in
    #: `tools/rotate_secret_key.py`'s reach.
    api_key: Mapped[str | None] = Column(Text, nullable=True, info={'encrypted': True})
    #: Who serves the node (``BackendKind``): ``openai`` for the customer's
    #: own and anything OpenAI-compatible, or a cloud's kind.
    kind: Mapped[str] = Column(Text, nullable=False, server_default=text("'openai'"))
    #: Vertex AI only: where the model runs.
    region: Mapped[str | None] = Column(Text, nullable=True)
    project: Mapped[str | None] = Column(Text, nullable=True)
    #: How requests to the node are authenticated (``AuthMethod``), and
    #: the method's settings — client ids, a service account's email —
    #: which are not secret. Always named: migration 0030 backfilled
    #: every row that was there before.
    auth: Mapped[str] = Column(Text, nullable=False)
    auth_settings: Mapped[Any] = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    #: A cloud node's stored credential (a service-account key, a client
    #: secret), Fernet-encrypted like ``api_key`` and never returned.
    #: Null means the server's own cloud identity.
    credential: Mapped[str | None] = Column(Text, nullable=True, info={'encrypted': True})
    #: The provider's own name for each model the node serves.
    model_ids: Mapped[Any] = Column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    max_concurrent: Mapped[int] = Column(Integer, nullable=False, server_default=text('64'))
    multimodal: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('false'))
    #: The longest reply a request may ask of it, in tokens; null leaves each model to what its server reported.
    max_output_tokens: Mapped[int | None] = Column(Integer, nullable=True)
    #: How long Claude keeps a prompt cache for its models, `5m` or `1h`; null is five minutes. Claude only.
    prompt_cache_ttl: Mapped[str | None] = Column(Text, nullable=True)
    #: Each served model's own settings, `[{"model", "enabled", "multimodal", "max_output_tokens", "max_concurrent",
    #: "prompt_cache_ttl"}]`.
    model_settings: Mapped[Any] = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    #: The ids an own server's `/models` listed when last asked, served or not; null when never asked.
    discovered_models: Mapped[Any] = Column(JSONB, nullable=True)
    #: What that listing reported of each model's limits, `[{"model", "max_output_tokens", "context_length"}]`.
    detected_limits: Mapped[Any] = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))

    enabled: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('true'))

    #: Who added it; a user id in the shared plane, so no foreign key.
    created_by_user_id: Mapped[str | None] = Column(Text, nullable=True)
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )
