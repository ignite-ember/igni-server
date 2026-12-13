"""The live view of the cloud's VMs: the gateway's snapshot and what an organisation's portal shows."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

#: What the usage figures cover: CPU and memory always, network and disk traffic once Fleet reports them, and
#: (the live view only) how much of each disk is used, once Fleet measures it (0.1.16).
UsageFigure = Literal['cpu', 'memory', 'network', 'disk', 'disk_space']

#: A VM that is not asleep, as the gateway sees it: working, awake and idle, or on its way in or out.
AwakeState = Literal['working', 'idle', 'suspending', 'waking']
#: What a gateway may say of a VM: an awake state, or Fleet 0.1.8's `running` or `paused`. A paused VM is
#: asleep (`docs/service-identity.md` §12.5), and so is one an older gateway calls `suspending`.
ReportedState = Literal['working', 'idle', 'suspending', 'waking', 'running', 'paused']
ProducerKind = Literal['person', 'app', 'space']


class LiveVmDisk(BaseModel):
    """One of a VM's disks as its node last measured it; a figure it could not measure is null."""

    #: `volume` (workspace and writable layer), `memory` (its memory state on the node), or a read-only
    #: `image`, `layer` or `base`; a name a newer Fleet adds is kept as it is.
    disk: str = Field(min_length=1, max_length=32)
    size_bytes: int | None = Field(default=None, ge=0)
    #: The volume: what the guest's own filesystem uses; the others: the blocks the node holds.
    used_bytes: int | None = Field(default=None, ge=0)
    #: The blocks the node's storage holds for it (a volume keeps blocks its guest freed).
    allocated_bytes: int | None = Field(default=None, ge=0)
    #: One copy on the node serves other VMs too: never added up as the VM's own.
    shared: bool = False


class LiveNodeDisk(BaseModel):
    """One of a node's filesystems: `data` (its data directory) or `volumes` (the volume storage)."""

    disk: str = Field(min_length=1, max_length=32)
    size_bytes: int | None = Field(default=None, ge=0)
    used_bytes: int | None = Field(default=None, ge=0)
    available_bytes: int | None = Field(default=None, ge=0)


class LiveVm(BaseModel):
    """One VM in the gateway's snapshot: awake, or paused in memory (asleep)."""

    org_id: str = Field(min_length=1)
    kind: ProducerKind
    producer_id: str = Field(min_length=1)
    state: ReportedState
    awake_since: datetime | None = None
    node_id: str | None = None
    cpu_pct: float | None = Field(default=None, ge=0)
    memory_used_mib: int | None = Field(default=None, ge=0)
    #: The memory the VM may grow to now, as the node set it.
    memory_limit_mib: int | None = Field(default=None, ge=0)
    #: Bytes a second over the node's last interval, in and out as the VM sees them; null from an older Fleet.
    network_in_bytes_per_s: float | None = Field(default=None, ge=0)
    network_out_bytes_per_s: float | None = Field(default=None, ge=0)
    disk_read_bytes_per_s: float | None = Field(default=None, ge=0)
    disk_write_bytes_per_s: float | None = Field(default=None, ge=0)
    #: Its disks, measured every 30 s; null from a Fleet before 0.1.16 or before its first measure.
    disks: list[LiveVmDisk] | None = Field(default=None, max_length=16)


class LiveNodePackageCache(BaseModel):
    """What a node's pull-through package cache holds, as the node last said; every figure has a default so that
    a cache report missing a field never refuses the whole snapshot."""

    #: The node's configuration has a `[package_cache]` table.
    configured: bool = False
    #: The cache is switched on in that table.
    enabled: bool = False
    #: It is answering on its loopback port.
    listening: bool = False
    objects: int = Field(default=0, ge=0)
    bytes: int = Field(default=0, ge=0)
    #: Its bounds: it keeps nothing above them.
    max_objects: int = Field(default=0, ge=0)
    max_bytes: int = Field(default=0, ge=0)
    #: Requests it served from the cache, and requests it had to fetch.
    hits: int = Field(default=0, ge=0)
    misses: int = Field(default=0, ge=0)
    #: Why it last failed; null when it did not.
    last_error: str | None = None


class LiveNode(BaseModel):
    """One node: its VMs, its memory in use against its capacity, and its CPU in use against its CPUs."""

    node_id: str = Field(min_length=1)
    vms: int = Field(ge=0)
    memory_used_mib: int = Field(ge=0)
    memory_capacity_mib: int | None = Field(default=None, ge=0)
    #: Its whole CPU in use, VMs' and its own, in per cent of one CPU; null from an older Fleet.
    cpu_pct: float | None = Field(default=None, ge=0)
    cpus: int | None = Field(default=None, ge=1)
    #: Its filesystems' space; null from a Fleet before 0.1.16.
    disks: list[LiveNodeDisk] | None = Field(default=None, max_length=16)
    #: Its package cache; null from a Fleet before 0.1.20.
    package_cache: LiveNodePackageCache | None = None


class CapacityApplied(BaseModel):
    """Which running limits the gateway enforces: the server's document at a revision, or its own config."""

    source: str
    revision: str | None = None
    fetched_at: datetime | None = None


class LiveWaiterDetail(BaseModel):
    """Why no node had room, from the node's refusal; shown to super admins only."""

    node: str | None = None
    message: str = Field(max_length=1000)
    needs_mib: int | None = None
    can_place_mib: int | None = None
    bound: str | None = None


class LiveWaiter(BaseModel):
    """A wake waiting for room; `class` and `reason` are kept as sent, known or not."""

    model_config = ConfigDict(populate_by_name=True)

    org_id: str = Field(min_length=1)
    kind: ProducerKind
    producer_id: str = Field(min_length=1)
    app_id: str | None = None
    profile_id: str | None = None
    wake_class: str = Field(alias='class', max_length=64)
    reason: str = Field(max_length=64)
    blocked_by: list[str] = Field(default_factory=list, max_length=8)
    #: Its place in line, 1-based as the contract says (§C3.10). The gateway counts from 1 and never sends 0,
    #: so a 0 is a producer's bug and is refused rather than quietly turned into 1.
    position: int = Field(ge=1)
    limit: int | None = None
    running: int | None = None
    priority: int | None = None
    level: int | None = None
    since: datetime
    eta_s: int | None = None
    interactive: bool = False
    detail: LiveWaiterDetail | None = None


class UnstartableVms(BaseModel):
    """How many of an organisation's suspended VMs on a node are bound to an image that node does not keep."""

    org_id: str = Field(min_length=1)
    node_id: str = Field(min_length=1)
    image: str = Field(min_length=1)
    #: Never 0: an entry with none is not sent.
    count: int = Field(ge=1)


class CloudLiveReport(BaseModel):
    """The gateway's whole snapshot; it replaces the previous one."""

    taken_at: datetime
    #: How often the gateway sends one, in seconds.
    interval_s: int = Field(ge=1, le=300)
    vms: list[LiveVm] = Field(default_factory=list, max_length=20_000)
    nodes: list[LiveNode] = Field(default_factory=list, max_length=1_000)
    capabilities: list[str] = Field(default_factory=list, max_length=64)
    capacity: CapacityApplied | None = None
    """Its limits' source and revision; null from a Fleet before 0.1.17."""
    waiting: list[LiveWaiter] = Field(default_factory=list, max_length=5000)
    """The oldest 5000 wakes waiting for room."""
    unstartable: list[UnstartableVms] = Field(default_factory=list, max_length=5000)
    """One entry per organisation, node and image; absent or empty when there are none."""

    @property
    def enforces_limits(self) -> bool:
        """The Fleet that sent it enforces running limits (0.1.17 and later)."""
        return 'capacity_limits' in self.capabilities


class CloudLiveAck(BaseModel):
    """Whether the snapshot replaced the stored one (false: the stored one is as new or newer)."""

    taken_at: datetime
    recorded: bool


class SnapshotReplaced(BaseModel):
    """What keeping a snapshot came to: whether it replaced the held one, and whether it opened a new minute."""

    recorded: bool
    #: The first snapshot of its UTC minute: the one the usage history samples.
    new_minute: bool = False


class LiveProducer(BaseModel):
    """One producer of the organisation with a cloud workspace, awake or asleep."""

    producer_id: str
    kind: ProducerKind
    #: A person's name or address; an app's name; its id when there is none.
    name: str
    #: The person's user id; null for an app or a space.
    user_id: str | None = None
    state: AwakeState | Literal['asleep'] = 'asleep'
    #: Asleep but still held in its node's memory: paused, not yet on disk.
    paused: bool = False
    awake_since: datetime | None = None
    #: Its VM profile's name.
    profile: str | None = None
    node_id: str | None = None
    cpu_pct: float | None = None
    memory_used_mib: int | None = None
    #: The memory its profile lets it grow to.
    memory_ceiling_mib: int | None = None
    #: Bytes a second, in and out as the VM sees them; null while asleep or from an older Fleet.
    network_in_bytes_per_s: float | None = None
    network_out_bytes_per_s: float | None = None
    disk_read_bytes_per_s: float | None = None
    disk_write_bytes_per_s: float | None = None
    #: How much of each of its disks is used, as last measured while it was on a node (paused too); null while
    #: asleep on disk or from a Fleet before 0.1.16.
    disks: list[LiveVmDisk] | None = None


class OrgWaiter(BaseModel):
    """One of the organisation's wakes waiting for room, as the portal lists it."""

    model_config = ConfigDict(populate_by_name=True)

    org_id: str
    producer_id: str
    kind: ProducerKind
    name: str
    user_id: str | None = None
    app_id: str | None = None
    profile_id: str | None = None
    profile: str | None = None
    """Its profile's name; its id when the feed has none."""
    wake_class: str = Field(alias='class')
    reason: str
    blocked_by: list[str]
    position: int
    limit: int | None = None
    running: int | None = None
    priority: int | None = None
    level: int | None = None
    since: datetime
    eta_s: int | None = None
    interactive: bool
    detail_text: str | None = None
    detail: LiveWaiterDetail | None = None
    """The node's own refusal; super admins only, null otherwise."""


class OrgUnstartable(BaseModel):
    """How many of the organisation's suspended VMs are bound to an image that will not start them."""

    #: The node; super admin only, null otherwise.
    node_id: str | None = None
    image: str
    count: int


class CloudLiveSummary(BaseModel):
    """The organisation's cloud in a line."""

    awake: int
    waiting: int = 0
    producers_total: int
    #: Memory the organisation's awake VMs use now.
    memory_used_mib: int
    #: The nodes' memory capacity; super admin only, null otherwise.
    memory_capacity_mib: int | None
    #: Awake VM-seconds reported for the current UTC day.
    awake_seconds_today: int


class OrgCloudLive(BaseModel):
    """An organisation's producers and what each VM is doing, as of the last snapshot."""

    #: When the snapshot was taken; null when none has arrived or it expired.
    reported_at: datetime | None
    #: Older than three of its intervals, or none at all: show it as "last seen".
    stale: bool
    interval_s: int
    summary: CloudLiveSummary
    #: What the snapshot reports: network and disk traffic, and disk space, only from a Fleet that sends them.
    figures: list[UsageFigure]
    #: Every producer with a cloud workspace, sorted by kind, then name, then id — never by state.
    producers: list[LiveProducer]
    #: Every node; super admin only, empty otherwise.
    nodes: list[LiveNode]
    waiting: list[OrgWaiter] = Field(default_factory=list)
    capacity_enforced: bool = False
    """The gateway enforces running limits and has applied every saved change."""
    unstartable: list[OrgUnstartable] = Field(default_factory=list)
    """Its suspended VMs that will not start: by node and image for a super admin, by image otherwise."""
