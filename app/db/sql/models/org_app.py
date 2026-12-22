"""OrgApp model — an app, the organisation's other kind of producer.

An app is registered by an org admin: its name and keys are a registered
client of kind `app` on the shared plane (`registered_clients`, whose
`client_id` is `app_id` here); what is the organisation's own about it
lives here. An app is in at most one group, which an admin chooses, and
acts only as itself, never on behalf of a person (`docs/service-identity.md` §11).
"""

from datetime import datetime, timezone
from typing import Final, Literal

from sqlalchemy import CheckConstraint, Column, ForeignKey, func, Integer, SmallInteger, Text, TIMESTAMP
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase

#: How the tool calls in an app's VMs are approved (igni-core `docs/design/sandbox-approvals.md`).
#: A connected client approves each call that needs it. What every app was before the column.
ASK: Final = 'ask'
#: The group's rules decide; whatever they do not allow is refused, and nothing waits.
RULES: Final = 'rules'
#: Every call runs: the VM is the boundary. igni's Bypass guard still stops a dangerous one.
SANDBOX: Final = 'sandbox'

ApprovalsMode = Literal['ask', 'rules', 'sandbox']

#: The loosest permission mode the people using an app may switch their session to (igni-core's mode names).
#: Asks before every call that needs it; Strict and Plan, which are stricter, stay open. Every app's default.
USERS_ASK: Final = 'default'
#: File edits run without asking; everything else still asks.
USERS_ACCEPT_EDITS: Final = 'acceptEdits'
#: Auto: no approvals at all.
USERS_AUTO: Final = 'bypassPermissions'

UserModeLimit = Literal['default', 'acceptEdits', 'bypassPermissions']


class OrgApp(TenantBase):
    __tablename__ = 'org_apps'
    __table_args__ = (
        CheckConstraint('max_running BETWEEN 1 AND 100000', name='ck_org_apps_max_running'),
        CheckConstraint('priority BETWEEN 1 AND 9', name='ck_org_apps_priority'),
        CheckConstraint("approvals IN ('ask', 'rules', 'sandbox')", name='ck_org_apps_approvals'),
        CheckConstraint(
            "user_mode_limit IN ('default', 'acceptEdits', 'bypassPermissions')", name='ck_org_apps_user_mode_limit'
        ),
    )

    #: The registered client's id — a different database, so no foreign key.
    app_id: Mapped[str] = Column(Text, primary_key=True)
    #: The member answerable for the app. Informational: the org's admins
    #: manage it. Nullable, never a foreign key, so it outlives them.
    owner_user_id: Mapped[str | None] = Column(Text, nullable=True)
    #: The VM profile its producers' microVMs get in the cloud; null is
    #: the organisation's default profile.
    vm_profile_id: Mapped[str | None] = Column(Text, ForeignKey('vm_profiles.id', ondelete='SET NULL'), nullable=True)
    #: The group whose pack, extensions, VM profile and model it gets in
    #: place of its own; null is none, and so its own.
    group_id: Mapped[str | None] = Column(Text, ForeignKey('org_groups.id', ondelete='SET NULL'), nullable=True)
    created_by_user_id: Mapped[str | None] = Column(Text, nullable=True)
    """How many of this app's workspaces, its spaces' included, may run at once; null: the organisation's."""
    max_running: Mapped[int | None] = Column(Integer, nullable=True)
    """Its priority while it waits for room, within its organisation's range; null: the organisation's."""
    priority: Mapped[int | None] = Column(SmallInteger, nullable=True)
    """How the tool calls in its VMs, its spaces' included, are approved: `ask`, `rules` or `sandbox`."""
    approvals: Mapped[str] = Column(Text, nullable=False, default=ASK, server_default=ASK)
    """The loosest mode its users may switch to: `default` (Ask), `acceptEdits` or `bypassPermissions` (Auto)."""
    user_mode_limit: Mapped[str] = Column(Text, nullable=False, default=USERS_ASK, server_default=USERS_ASK)
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )
