"""VmProfile model — what a producer's microVM is given, defined by the org admin.

The org admin defines named profiles and assigns one to each group and
each app; a person gets their group's. A group or app with none
assigned gets the organisation's default profile (`is_default`, one per
organisation, made on first use). The gateway gets each producer's
profile on the producers feed, with a `profile_version` that changes
whenever anything in it does (`docs/service-identity.md` §11.3, §12).
"""

from datetime import datetime, timezone
import uuid

from sqlalchemy import Boolean, CheckConstraint, Column, func, Index, Integer, Text, text, TIMESTAMP, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class VmProfile(TenantBase):
    __tablename__ = 'vm_profiles'
    __table_args__ = (
        UniqueConstraint('name', name='uq_vm_profiles_name'),
        Index('uq_vm_profiles_one_default', 'is_default', unique=True, postgresql_where=text('is_default')),
        CheckConstraint('erase_after_idle_days IS NULL OR erase_after_idle_days >= 1', name='ck_vm_profiles_idle_days'),
        CheckConstraint('pause_max_s IS NULL OR pause_max_s BETWEEN 0 AND 86400', name='ck_vm_profiles_pause_max_s'),
        CheckConstraint('max_running BETWEEN 1 AND 100000', name='ck_vm_profiles_max_running'),
        CheckConstraint(
            'keep_awake_max_s IS NULL OR keep_awake_max_s BETWEEN 1 AND 86400', name='ck_vm_profiles_keep_awake_max'
        ),
    )

    id: Mapped[str] = Column(Text, primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = Column(Text, nullable=False)
    is_default: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('false'), default=False)
    #: The most memory the VM may have, its size at boot. A change
    #: applies at the producer's next cold boot.
    memory_mib: Mapped[int] = Column(Integer, nullable=False)
    #: What the VM normally has; the node's balloon holds the rest back
    #: until the VM needs it. A change applies at once.
    normal_memory_mib: Mapped[int] = Column(Integer, nullable=False, server_default=text('1024'), default=1024)
    vcpus: Mapped[int] = Column(Integer, nullable=False)
    #: Seconds idle before the VM is paused; null is never.
    idle_before_pause_s: Mapped[int | None] = Column(Integer, nullable=True)
    #: What the node expects the VM to use, for placing it; null: the
    #: node's own rule (a share of `memory_mib`).
    expected_memory_mib: Mapped[int | None] = Column(Integer, nullable=True)
    #: `{"apt": [...], "pip": [...], "npm": [...]}`, built into the
    #: profile's read-only layer.
    packages: Mapped[dict[str, list[str]]] = Column(JSONB, nullable=False, default=dict)
    #: Run as root when the profile's layer is built; null for none.
    setup_script: Mapped[str | None] = Column(Text, nullable=True)
    #: A new VM's volume, in GiB, and how far an org admin may grow one.
    volume_gib: Mapped[int] = Column(Integer, nullable=False, server_default=text('10'), default=10)
    volume_max_gib: Mapped[int] = Column(Integer, nullable=False, server_default=text('50'), default=50)
    #: An app's or a space's VM not woken for this many days has its
    #: state and volume erased (the app stays; its next wake starts
    #: fresh); null is never. Never applied to a person's VM. At most the
    #: platform's `max_erase_after_idle_days` (`docs/service-identity.md` §12.2).
    erase_after_idle_days: Mapped[int | None] = Column(Integer, nullable=True)
    #: Whether a VM with this profile may reach the internet. False: it
    #: reaches only what its node allows (`[[network.allow]]`). Granting
    #: it is a security decision; a node that may not grant it (air-gapped,
    #: or without the capability) starts the VM internal-only anyway.
    internet: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('false'), default=False)
    #: Dangerous guest paths the profile's layer may change (§12.5); only a super admin adds one.
    privileged_paths: Mapped[list[str]] = Column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb"), default=list
    )
    #: With `internet`, the only host names its VMs reach: `[{"host", "ports"}]`; empty: the whole internet.
    egress_hosts: Mapped[list[dict]] = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"), default=list)
    #: Whether an app's and a space's VM with this profile runs Docker (root inside the VM); a person's always does.
    docker: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('false'), default=False)
    #: Whether the people using its workspaces may open a terminal; an app's only when the app itself has the profile.
    terminal: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('false'), default=False)
    #: Whether the people using its workspaces may browse and read their files.
    files: Mapped[bool] = Column(Boolean, nullable=False, server_default=text('true'), default=True)
    #: Seconds a paused VM stays in memory before it goes to disk; null: the default, 300.
    pause_max_s: Mapped[int | None] = Column(Integer, nullable=True)
    #: Seconds a workspace of this profile may be held awake; null: the platform's cap.
    keep_awake_max_s: Mapped[int | None] = Column(Integer, nullable=True)
    """How many workspaces of this profile may run at once; never part of the profile's version."""
    max_running: Mapped[int | None] = Column(Integer, nullable=True)
    #: When someone last asked Fleet to build the profile's layer again; never part of its versions.
    layer_rebuild_at: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)
    created_by_user_id: Mapped[str | None] = Column(Text, nullable=True)
    updated_by_user_id: Mapped[str | None] = Column(Text, nullable=True)
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )
    updated_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc), server_default=func.now()
    )
