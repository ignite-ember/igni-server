"""Pydantic schemas for VM profiles, the platform's caps and an organisation's quota.

See `docs/service-identity.md` §12.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, field_validator, model_validator, StringConstraints

from app.api.base_v1.schema.effective_vm_profile import EffectiveVmProfile, VmPackages
from app.api.base_v1.schema.egress_host import EgressHost, EgressHosts, MAX_EGRESS_HOSTS
from app.api.base_v1.schema.last_layer_build import LastLayerBuild
from app.api.base_v1.schema.vm_commands import Requester
from app.config import settings
from app.db.sql.models.org_group import MAX_SPACES
from app.security.producer import ProducerRef

#: The largest setup script, in characters.
MAX_SETUP_SCRIPT = 65536

#: The largest volume anything may name, in GiB — the caps set the real limit.
MAX_VOLUME_GIB = 65536

#: The most days anything may name for erasure after inactivity — the caps set the real limit.
MAX_IDLE_DAYS = 3650

#: How long a paused VM stays in memory when its profile names nothing, in seconds.
DEFAULT_PAUSE_MAX_S = 300

#: The longest pause in memory anything may name, in seconds — the caps set the real limit.
MAX_PAUSE_S = 86400

#: The most privileged paths one profile may name.
MAX_PRIVILEGED_PATHS = 64


class VmProfileShape(BaseModel):
    """Everything a profile says but its name: what a VM gets from it.

    Also what an app or an extension asks for (`VmProfileRequestSettings`).
    """

    #: The most memory the VM may have: its size at boot, which cannot
    #: change while it runs. Left out: the deployment's Standard value
    #: (`settings.cloud_vm`), as for every field below that has one.
    memory_mib: int = Field(default_factory=lambda: settings.cloud_vm.standard_memory_mib, ge=128, le=1_048_576)
    #: What the VM normally has. The node keeps the rest in the VM's
    #: balloon and gives it, up to `memory_mib`, while the VM needs it
    #: (a native build) and the node has room; it takes it back when the
    #: need is over and before the VM pauses.
    normal_memory_mib: int = Field(
        default_factory=lambda: settings.cloud_vm.standard_normal_memory_mib, ge=128, le=1_048_576
    )
    #: What the node expects the VM to use, for placing it; null: the
    #: node's own rule (a share of `memory_mib`).
    expected_memory_mib: int | None = Field(default=None, ge=128, le=1_048_576)
    vcpus: int = Field(default_factory=lambda: settings.cloud_vm.standard_vcpus, ge=1, le=256)
    #: Seconds idle before the VM is paused; null is never.
    idle_before_pause_s: int | None = Field(
        default_factory=lambda: settings.cloud_vm.standard_idle_before_pause_s, ge=0
    )
    packages: VmPackages = Field(default_factory=VmPackages)
    setup_script: str | None = Field(default=None, max_length=MAX_SETUP_SCRIPT)
    #: The volume a new VM of this profile gets, in GiB.
    volume_gib: int = Field(default_factory=lambda: settings.cloud_vm.standard_volume_gib, ge=1, le=MAX_VOLUME_GIB)
    #: How far an org admin may grow one producer's volume, in GiB.
    volume_max_gib: int = Field(
        default_factory=lambda: settings.cloud_vm.standard_volume_max_gib, ge=1, le=MAX_VOLUME_GIB
    )
    #: Apps and their spaces only: a VM not woken for this many days has
    #: its state and volume erased; the app stays, and its next wake
    #: starts fresh. Null is never; a legal hold on the app stops it. A
    #: person's VM is never erased this way while they are a member (§12.2).
    erase_after_idle_days: int | None = Field(
        default_factory=lambda: settings.cloud_vm.standard_erase_after_idle_days, ge=1, le=MAX_IDLE_DAYS
    )
    #: Whether the VM may reach the internet. False (the default): only
    #: what its node allows (`[[network.allow]]`). True is a security
    #: grant an org admin makes, or approves when an app or an extension
    #: asks; a node that may not grant internet (air-gapped, or without the
    #: capability) still starts the VM internal-only (§12.4).
    internet: bool = False
    #: Whether the people using its workspaces may open a terminal in them. A security grant, asked for and
    #: approved as `internet` is; an app's people get it only from a profile assigned to the app itself.
    terminal: bool = False

    @model_validator(mode='after')
    def _volume_fits(self) -> VmProfileShape:
        if self.volume_gib > self.volume_max_gib:
            raise ValueError('volume_gib may not exceed volume_max_gib')
        return self

    @model_validator(mode='after')
    def _normal_fits(self) -> VmProfileShape:
        if self.normal_memory_mib > self.memory_mib:
            raise ValueError('normal_memory_mib may not exceed memory_mib')
        if self.expected_memory_mib is not None and self.expected_memory_mib > self.memory_mib:
            raise ValueError('expected_memory_mib may not exceed memory_mib')
        return self


class VmProfileSettings(VmProfileShape):
    """Everything a profile says — what an org admin writes, whole."""

    name: str = Field(min_length=1, max_length=60)
    #: Seconds a paused VM stays in memory before it goes to disk; 0: at
    #: once. Null: `DEFAULT_PAUSE_MAX_S`. Served clamped to `max_pause_s`.
    pause_max_s: int | None = Field(default=None, ge=0, le=MAX_PAUSE_S)
    #: Dangerous guest paths the profile's layer may change (§12.5). Only a
    #: super admin adds one; an org admin may remove. Null keeps what the
    #: profile has.
    privileged_paths: list[Annotated[str, StringConstraints(max_length=512)]] | None = Field(
        default=None, max_length=MAX_PRIVILEGED_PATHS
    )
    #: With `internet`, the only host names its VMs reach on the internet (and on which ports); empty: the whole
    #: internet. Kept but without effect while `internet` is false. Fleet 0.2.0 enforces it per VM by name; an
    #: older node grants such a profile no internet at all.
    egress_hosts: list[EgressHost] = Field(default_factory=list, max_length=MAX_EGRESS_HOSTS)
    #: Whether an app's and a space's VM with this profile runs Docker. Docker is root inside the VM, so off
    #: (the default) keeps their commands away from igni there; a person's VM runs it either way. Fleet 0.2.1.
    docker: bool = False
    #: Whether the people using its workspaces may browse and read their files; igni enforces it there. The
    #: agent's own tools, attachments and downloads through a signed link are not limited by it.
    files: bool = True

    @field_validator('egress_hosts')
    @classmethod
    def _egress_once(cls, hosts: list[EgressHost]) -> list[EgressHost]:
        return EgressHosts.checked(hosts)


class VmProfileResponse(VmProfileSettings):
    privileged_paths: list[str] = Field(default_factory=list)
    id: str
    is_default: bool
    #: Changes whenever anything in the profile does.
    version: str
    #: Changes whenever its packages or setup script do — the layer to rebuild.
    packages_version: str
    #: False when a cap was lowered after it was saved; it is then served clamped.
    within_caps: bool
    created_at: datetime
    updated_at: datetime
    last_build: LastLayerBuild | None = None
    """The latest build of its layer the gateway reported; null before the first."""
    layer_rebuild_at: datetime | None = None
    """When its layer was last asked to be built again; null when never."""


class PlatformVmCapsBody(BaseModel):
    """The super admin's limits on every profile."""

    max_memory_mib: int = Field(ge=128, le=1_048_576)
    max_vcpus: int = Field(ge=1, le=256)
    #: The longest `idle_before_pause`; null allows any, never included.
    max_idle_before_pause_s: int | None = Field(default=None, ge=0)
    #: The largest volume a profile may let a VM have (`volume_max_gib`), in GiB.
    max_volume_gib: int = Field(default=200, ge=1, le=MAX_VOLUME_GIB)
    #: The longest `erase_after_idle_days`; null allows any, never
    #: included. Set, every profile must erase an unwoken VM within it.
    max_erase_after_idle_days: int | None = Field(default=None, ge=1, le=MAX_IDLE_DAYS)
    #: The longest a profile may keep a paused VM in memory, in seconds.
    max_pause_s: int = Field(default=3600, ge=0, le=MAX_PAUSE_S)


class PlatformVmCapsResponse(PlatformVmCapsBody):
    updated_at: datetime | None = None


class OrgVmQuotaBody(BaseModel):
    #: The super admin's ceiling: VM-seconds awake per calendar month for the whole organisation;
    #: null is the server's default.
    awake_vm_seconds_per_month: int | None = Field(default=None, ge=0)


class OrgOwnAwakeBody(BaseModel):
    """The organisation's own allowance, set by its admins; at most the ceiling. Null is the ceiling."""

    own_awake_vm_seconds_per_month: int | None = Field(default=None, ge=0)


class OrgVmQuotaResponse(OrgVmQuotaBody, OrgOwnAwakeBody):
    org_id: str
    #: The server's default, which applies when the super admin set no ceiling.
    server_default_vm_seconds_per_month: int | None = None
    #: What is enforced: the smaller of the ceiling (or default) and the organisation's own; null is unlimited.
    effective_vm_seconds_per_month: int | None = None
    #: Whether this month's allowance is used up, so new wakes are refused.
    exhausted: bool = False
    enforced: bool = True
    updated_at: datetime | None = None


class ServerAwakeAllowance(BaseModel):
    """The server's default awake allowance per organisation per calendar month; null is unlimited."""

    awake_vm_seconds_per_month: int | None = Field(default=None, ge=0)
    updated_at: datetime | None = None


class AssignVmProfile(BaseModel):
    #: The profile to give; null puts it back on the organisation's default.
    profile_id: str | None = None


class ProducerAssignment(BaseModel):
    id: str
    name: str
    #: Null: the organisation's default profile.
    vm_profile_id: str | None


class GroupAssignment(ProducerAssignment):
    """A group's profile, which every person in it gets."""

    #: How many people are in the group.
    member_count: int = 0
    #: The profiles, besides `vm_profile_id`, its people may pick for a further space (§12.9).
    space_profile_ids: list[str] = Field(default_factory=list)
    #: How many spaces each of its people may keep, their default space included; 1 is no further one.
    max_spaces: int = 1


#: The most profiles one group may list for its people's spaces.
MAX_SPACE_PROFILES = 64


class GroupSpaceProfilesBody(BaseModel):
    """`PUT .../groups/{group_id}/space-profiles`: both settings, whole."""

    #: The profiles, besides the group's own, its people may pick for a further space. The group's own
    #: profile is always theirs, listed or not; empty offers no other.
    profile_ids: list[str] = Field(default_factory=list, max_length=MAX_SPACE_PROFILES)
    #: How many spaces each of its people may keep, their default space included.
    max_spaces: int = Field(ge=1, le=MAX_SPACES)

    @field_validator('profile_ids')
    @classmethod
    def _once_each(cls, value: list[str]) -> list[str]:
        """Each profile once, in the order first named."""
        return list(dict.fromkeys(value))


class GroupSpaceProfiles(BaseModel):
    """A group's spaces settings, as stored."""

    group_id: str
    #: Null: the organisation's default profile, on which each of its people's default space runs.
    vm_profile_id: str | None
    space_profile_ids: list[str]
    max_spaces: int


class AppAssignment(ProducerAssignment):
    """An app's own profile, which it gets only while it is in no group."""

    #: The group whose profile the app gets in place of its own; null is none.
    group_id: str | None = None


class VmProfilesOverview(BaseModel):
    """One organisation's profiles and who has which — the profiles page."""

    org_id: str
    caps: PlatformVmCapsResponse
    quota: OrgVmQuotaResponse
    default_profile_id: str
    profiles: list[VmProfileResponse]
    groups: list[GroupAssignment]
    apps: list[AppAssignment]


class ProducerVmProfile(EffectiveVmProfile):
    """The profile a producer's VM gets, with that producer's volume (§12, §12.1)."""

    #: This producer's volume, in GiB: the profile's, or more where an
    #: org admin grew it. It never shrinks.
    volume_gib: int
    #: Whether the people using this producer's workspace may open a terminal: as the profile says, and for an
    #: app or a space only when the profile is assigned to the app itself.
    terminal: bool = False
    #: Whether they may browse and read its files.
    files: bool = True


class GrowVolume(BaseModel):
    #: The new size, in GiB: more than now, at most the profile's maximum.
    gib: int = Field(ge=1, le=MAX_VOLUME_GIB)


class ProducerVolume(BaseModel):
    """One producer's volume size, as an admin grew it (`docs/service-identity.md` §12.1)."""

    org_id: str
    producer: ProducerRef
    #: The life of the producer the size is for (§11.3); a new one starts afresh.
    incarnation: str
    volume_gib: int
    volume_max_gib: int
    #: Who grew it last, when; null while it has the profile's size.
    grown_by: Requester | None = None
    grown_at: datetime | None = None
