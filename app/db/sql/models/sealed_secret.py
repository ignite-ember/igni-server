"""Sealed secrets: values a service may use in a function and nobody can read, and the rules set beside secrets.

`sealed_secrets` is a table of its own beside `named_secrets`, not a column on
it: a server that does not know sealed secrets — an older one, after a
rollback — never finds one among those it hands to VMs.

`secret_locks` and `sealed_only_levels` hold what an admin decides about the
levels below: a name no lower level may replace, and a level under which
every new secret is sealed.
"""

from datetime import datetime, timezone
from typing import Final, Literal
import uuid

from sqlalchemy import CheckConstraint, Column, func, Text, TIMESTAMP, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase
from app.db.sql.models.named_secret import SecretScopeKind

#: A value stored as it was typed in.
VALUE_KIND: Final = 'value'

SealedKind = Literal['value']


class SealedSecret(TenantBase):
    __tablename__ = 'sealed_secrets'
    __table_args__ = (
        UniqueConstraint('scope', 'scope_id', 'name', name='uq_sealed_secrets_scope_name'),
        CheckConstraint(
            "scope IN ('organisation', 'group', 'app', 'profile', 'space', 'person')", name='ck_sealed_secrets_scope'
        ),
        CheckConstraint("kind IN ('value')", name='ck_sealed_secrets_kind'),
    )

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))
    scope: Mapped[SecretScopeKind] = Column(Text, nullable=False)
    #: As in `named_secrets`: the organisation's, group's, app's, VM profile's, space's or person's id.
    scope_id: Mapped[str] = Column(Text, nullable=False)
    name: Mapped[str] = Column(Text, nullable=False)
    #: Encrypted; `info['encrypted']` puts it in `tools/rotate_secret_key.py`'s reach.
    value: Mapped[str] = Column(Text, nullable=False, info={'encrypted': True})
    #: The client ids of the services that may use it in a function. Empty: none.
    services: Mapped[list[str]] = Column(JSONB, nullable=False, default=list, server_default='[]')
    #: The systems it may be used with, each `{"host", "port"}`. Empty: none.
    addresses: Mapped[list[dict[str, object]]] = Column(JSONB, nullable=False, default=list, server_default='[]')
    kind: Mapped[SealedKind] = Column(Text, nullable=False, default=VALUE_KIND, server_default=VALUE_KIND)
    #: The person who last set it; null when an app set its space's.
    updated_by: Mapped[str | None] = Column(Text, nullable=True)
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )


class SecretLock(TenantBase):
    """A secret of a level that no level below may replace, sealed or not. It goes when the secret does."""

    __tablename__ = 'secret_locks'
    __table_args__ = (CheckConstraint("scope IN ('organisation', 'profile', 'group')", name='ck_secret_locks_scope'),)

    scope: Mapped[SecretScopeKind] = Column(Text, primary_key=True)
    scope_id: Mapped[str] = Column(Text, primary_key=True)
    name: Mapped[str] = Column(Text, primary_key=True)


class SealedOnlyLevel(TenantBase):
    """A group or VM profile whose new secrets, and those of every level below, must be sealed."""

    __tablename__ = 'sealed_only_levels'
    __table_args__ = (CheckConstraint("scope IN ('profile', 'group')", name='ck_sealed_only_levels_scope'),)

    scope: Mapped[SecretScopeKind] = Column(Text, primary_key=True)
    scope_id: Mapped[str] = Column(Text, primary_key=True)
