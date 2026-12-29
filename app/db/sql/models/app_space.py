"""AppSpace model — a space: a producer of its own, owned by an app or by a person.

An app's space is one end user of the app. The app declares it, by its own
name for the user (`external_id`, unique within the app); igni server gives
it an id. It gets its own VM, volume, keys and database login, its app's VM
profile and extensions, and is in no group (`docs/service-identity.md` §17).
Deleted with its app.

A person's space is one of their own cloud machines (§17.6): a name unique
to them whatever its case, and the VM profile they picked from those their
group lists (`org_group_vm_profiles`). Their default space is the VM they
always had, on their group's own profile: one row with `is_default`, whose
producer stays `person:<id>`; each further one is `space:<id>`. Exactly one
owner per row, the app or the person.
"""

from datetime import datetime, timezone
from typing import Final, Literal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    ForeignKey,
    func,
    Index,
    Text,
    text,
    TIMESTAMP,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase

#: The producer kind of a space.
SPACE = 'space'

#: Who a space belongs to: an app (one of its users) or a person (one of their machines).
SpaceOwnerKind = Literal['app', 'person']

#: The longest name a person may give a space.
SPACE_NAME_MAX: Final = 64


class AppSpace(TenantBase):
    __tablename__ = 'app_spaces'
    __table_args__ = (
        UniqueConstraint('app_id', 'external_id', name='uq_app_spaces_app_external'),
        Index('idx_app_spaces_app', 'app_id'),
        CheckConstraint(
            '(app_id IS NOT NULL AND external_id IS NOT NULL AND owner_user_id IS NULL AND name IS NULL '
            'AND vm_profile_id IS NULL AND NOT is_default) '
            'OR (app_id IS NULL AND external_id IS NULL AND owner_user_id IS NOT NULL AND name IS NOT NULL)',
            name='ck_app_spaces_one_owner',
        ),
        CheckConstraint('NOT is_default OR vm_profile_id IS NULL', name='ck_app_spaces_default_on_group_profile'),
        CheckConstraint(f'char_length(name) BETWEEN 1 AND {SPACE_NAME_MAX}', name='ck_app_spaces_name_length'),
        Index(
            'uq_app_spaces_owner_name',
            text('owner_user_id'),
            text('lower(name)'),
            unique=True,
            postgresql_where=text('owner_user_id IS NOT NULL'),
        ),
        Index('uq_app_spaces_owner_default', 'owner_user_id', unique=True, postgresql_where=text('is_default')),
        Index('idx_app_spaces_vm_profile', 'vm_profile_id'),
    )

    id: Mapped[str] = Column(Text, primary_key=True)
    #: The app whose user this is; null on a person's space.
    app_id: Mapped[str | None] = Column(Text, ForeignKey('org_apps.app_id', ondelete='CASCADE'), nullable=True)
    #: The app's own name for its user — it may name a person of the app's. Null on a person's space.
    external_id: Mapped[str | None] = Column(Text, nullable=True)
    #: The person whose machine this is (a shared-plane user id); null on an app's space.
    owner_user_id: Mapped[str | None] = Column(Text, nullable=True)
    #: The person's name for it; null on an app's space.
    name: Mapped[str | None] = Column(Text, nullable=True)
    #: The profile the person picked; null on their default space, which runs on their group's own.
    vm_profile_id: Mapped[str | None] = Column(
        Text, ForeignKey('vm_profiles.id', ondelete='SET NULL', name='fk_app_spaces_vm_profile'), nullable=True
    )
    #: The person's default space: the VM they always had, producer `person:<id>`.
    is_default: Mapped[bool] = Column(Boolean, nullable=False, default=False, server_default=text('false'))
    last_used_at: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )

    @property
    def owner_kind(self) -> SpaceOwnerKind:
        return 'person' if self.owner_user_id is not None else 'app'

    @property
    def owning_app_id(self) -> str:
        """The app whose user this is. Only an app's space has one: `SpacesDB` hands app code no other."""
        if self.app_id is None:
            raise ValueError(f"space {self.id} is a person's, not an app's")
        return self.app_id
