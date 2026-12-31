"""NamedSecret model — a name and a value given to the agents of one scope's workspaces.

A secret belongs to one scope: the organisation, a VM profile, a group, an app,
an app's space, or a person. Its value is encrypted under `SECRET_ENCRYPTION_KEY`
and is never shown back; igni in a cloud VM reads the merged set at session start and
puts it in its agents' shell environment. What no VM may get is a sealed
secret, in a table of its own (`app.db.sql.models.sealed_secret`).
"""

from datetime import datetime, timezone
from typing import Final, Literal
import uuid

from sqlalchemy import CheckConstraint, Column, func, Text, TIMESTAMP, UniqueConstraint
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase

#: The scopes a secret is attached to, and what `scope_id` then names.
ORGANISATION_SCOPE: Final = 'organisation'
GROUP_SCOPE: Final = 'group'
APP_SCOPE: Final = 'app'
PROFILE_SCOPE: Final = 'profile'
SPACE_SCOPE: Final = 'space'
PERSON_SCOPE: Final = 'person'

SecretScopeKind = Literal['organisation', 'group', 'app', 'profile', 'space', 'person']


class NamedSecret(TenantBase):
    __tablename__ = 'named_secrets'
    __table_args__ = (
        UniqueConstraint('scope', 'scope_id', 'name', name='uq_named_secrets_scope_name'),
        CheckConstraint(
            "scope IN ('organisation', 'group', 'app', 'profile', 'space', 'person')", name='ck_named_secrets_scope'
        ),
    )

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))
    scope: Mapped[SecretScopeKind] = Column(Text, nullable=False)
    #: The organisation id, group id, app id, VM profile id, `app_spaces.id` or the person's user id.
    scope_id: Mapped[str] = Column(Text, nullable=False)
    name: Mapped[str] = Column(Text, nullable=False)
    #: Fernet-encrypted; `info['encrypted']` puts it in `tools/rotate_secret_key.py`'s reach.
    value: Mapped[str] = Column(Text, nullable=False, info={'encrypted': True})
    #: The person who last set it — the person themselves or an admin; null when the app set its space's.
    updated_by: Mapped[str | None] = Column(Text, nullable=True)
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )
