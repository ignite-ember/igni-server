"""The cloud's usage history: each VM's CPU, memory and traffic and each node's load, on a shared time axis."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel

from app.api.base_v1.schema.cloud_live import ProducerKind, UsageFigure


class VmUsagePoint(BaseModel):
    """One VM over one step: averages over the step (asleep counts as 0) and the peaks sampled in it."""

    at: datetime
    #: Average CPU, in per cent of one vCPU.
    cpu_pct: float
    cpu_pct_peak: float
    #: Average memory in use, MiB.
    memory_mib: float
    memory_mib_peak: int
    #: The node it was on when last sampled in the step.
    node_id: str | None = None
    #: Average and peak bytes a second, in and out as the VM sees them; null when not reported in the step.
    network_in_bytes_per_s: float | None = None
    network_in_bytes_per_s_peak: float | None = None
    network_out_bytes_per_s: float | None = None
    network_out_bytes_per_s_peak: float | None = None
    disk_read_bytes_per_s: float | None = None
    disk_read_bytes_per_s_peak: float | None = None
    disk_write_bytes_per_s: float | None = None
    disk_write_bytes_per_s_peak: float | None = None


class VmUsageSeries(BaseModel):
    """One producer's VM: whose it is and its points, only the steps it was sampled in."""

    org_id: str
    kind: ProducerKind
    producer_id: str
    #: A person's name or address, an app's name; its id when there is none.
    name: str
    points: list[VmUsagePoint]


class NodeUsagePoint(BaseModel):
    """One node over one step: VMs, memory and CPU in use on average, their peaks, and its capacity."""

    at: datetime
    vms: float
    memory_used_mib: float
    memory_used_mib_peak: int
    memory_capacity_mib: int | None = None
    #: Its whole CPU in use, in per cent of one CPU; null when not reported in the step.
    cpu_pct: float | None = None
    cpu_pct_peak: float | None = None
    cpus: int | None = None


class NodeUsageSeries(BaseModel):
    """One node and its points."""

    node_id: str
    points: list[NodeUsagePoint]


class CloudUsageHistory(BaseModel):
    """An organisation's VMs over a time range, and the nodes for a super admin."""

    start: datetime
    end: datetime
    #: Seconds per point.
    step_s: int
    #: The stored period the points were read from: 60 (a minute) or 900 (fifteen minutes).
    resolution_s: int
    #: The start of every step in the range, oldest first: the shared time axis.
    times: list[datetime]
    #: What the points carry: network and disk only when Fleet reported them in the range.
    figures: list[UsageFigure]
    #: Sorted by kind, then name, then id.
    vms: list[VmUsageSeries]
    #: Every node; super admin only, empty otherwise.
    nodes: list[NodeUsageSeries]
