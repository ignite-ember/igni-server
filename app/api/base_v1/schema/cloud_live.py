"""The live view of the cloud's VMs: the gateway's snapshot and what an organisation's portal shows."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

#: What the usage figures cover: CPU and memory always, network and disk traffic once Fleet reports them.
UsageFigure = Literal['cpu', 'memory', 'network', 'disk']

#: A VM that is not asleep, as the gateway sees it: working, awake and idle, or on its way in or out.
AwakeState = Literal['working', 'idle', 'suspending', 'waking']
#: What a gateway may say of a VM: an awake state, or Fleet 0.1.8's `running` or `paused`. A paused VM is
#: asleep (`docs/service-identity.md` §12.5), and so is one an older gateway calls `suspending`.
ReportedState = Literal['working', 'idle', 'suspending', 'waking', 'running', 'paused']
ProducerKind = Literal['person', 'app', 'space']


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


class LiveNode(BaseModel):
    """One node: its VMs, its memory in use against its capacity, and its CPU in use against its CPUs."""

    node_id: str = Field(min_length=1)
    vms: int = Field(ge=0)
    memory_used_mib: int = Field(ge=0)
    memory_capacity_mib: int | None = Field(default=None, ge=0)
    #: Its whole CPU in use, VMs' and its own, in per cent of one CPU; null from an older Fleet.
    cpu_pct: float | None = Field(default=None, ge=0)
    cpus: int | None = Field(default=None, ge=1)


class CloudLiveReport(BaseModel):
    """The gateway's whole snapshot; it replaces the previous one."""

    taken_at: datetime
    #: How often the gateway sends one, in seconds.
    interval_s: int = Field(ge=1, le=300)
    vms: list[LiveVm] = Field(default_factory=list, max_length=20_000)
    nodes: list[LiveNode] = Field(default_factory=list, max_length=1_000)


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


class CloudLiveSummary(BaseModel):
    """The organisation's cloud in a line."""

    awake: int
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
    #: What the snapshot reports: network and disk only from a Fleet that sends them.
    figures: list[UsageFigure]
    #: Every producer with a cloud workspace, sorted by kind, then name, then id — never by state.
    producers: list[LiveProducer]
    #: Every node; super admin only, empty otherwise.
    nodes: list[LiveNode]
