"""The cloud's usage history: each VM's and each node's CPU and memory, laid on a shared time axis."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from app.api.base_v1.schema.cloud_live import ProducerKind

#: What the history holds a series of. Fleet reports neither network nor disk throughput yet.
UsageFigure = Literal['cpu', 'memory']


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


class VmUsageSeries(BaseModel):
    """One producer's VM: whose it is and its points, only the steps it was sampled in."""

    org_id: str
    kind: ProducerKind
    producer_id: str
    #: A person's name or address, an app's name; its id when there is none.
    name: str
    points: list[VmUsagePoint]


class NodeUsagePoint(BaseModel):
    """One node over one step: VMs and memory in use on average, its peak, and its capacity."""

    at: datetime
    vms: float
    memory_used_mib: float
    memory_used_mib_peak: int
    memory_capacity_mib: int | None = None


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
    figures: list[UsageFigure]
    #: Sorted by kind, then name, then id.
    vms: list[VmUsageSeries]
    #: Every node; super admin only, empty otherwise.
    nodes: list[NodeUsageSeries]
