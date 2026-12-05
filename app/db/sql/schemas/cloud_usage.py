"""Rows the usage history's queries return: one VM, one node, or one step's snapshot count."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class StepSamples(BaseModel):
    """How many snapshots were sampled in one step."""

    at: datetime
    samples: int


class VmStepRow(BaseModel):
    """One VM's sums and peaks over one step."""

    at: datetime
    org_id: str
    producer_kind: str
    producer_id: str
    node_id: str | None
    cpu_pct_sum: float
    cpu_pct_max: float
    memory_used_mib_sum: int
    memory_used_mib_max: int
    #: Bytes a second; null when no sample in the step reported them.
    network_in_bytes_per_s_sum: float | None = None
    network_in_bytes_per_s_max: float | None = None
    network_out_bytes_per_s_sum: float | None = None
    network_out_bytes_per_s_max: float | None = None
    disk_read_bytes_per_s_sum: float | None = None
    disk_read_bytes_per_s_max: float | None = None
    disk_write_bytes_per_s_sum: float | None = None
    disk_write_bytes_per_s_max: float | None = None


class NodeStepRow(BaseModel):
    """One node's sums and peaks over one step."""

    at: datetime
    node_id: str
    vms_sum: int
    memory_used_mib_sum: int
    memory_used_mib_max: int
    memory_capacity_mib: int | None
    cpu_pct_sum: float | None = None
    cpu_pct_max: float | None = None
    cpus: int | None = None


class UsageWindow(BaseModel):
    """What a read asks for: the stored period to read, the range and the step to sum over."""

    resolution_s: int
    start: datetime
    end: datetime
    step_s: int


class VmPeriodRow(BaseModel):
    """One VM's figures from one snapshot, as added to one stored period."""

    resolution_s: int
    bucket_start: datetime
    org_id: str
    producer_kind: str
    producer_id: str
    node_id: str | None
    samples: int = 1
    cpu_pct_sum: float
    cpu_pct_max: float
    memory_used_mib_sum: int
    memory_used_mib_max: int
    memory_limit_mib: int | None
    #: Bytes a second from this snapshot, as sum and peak alike; null when it did not report them.
    network_in_bytes_per_s_sum: float | None = None
    network_in_bytes_per_s_max: float | None = None
    network_out_bytes_per_s_sum: float | None = None
    network_out_bytes_per_s_max: float | None = None
    disk_read_bytes_per_s_sum: float | None = None
    disk_read_bytes_per_s_max: float | None = None
    disk_write_bytes_per_s_sum: float | None = None
    disk_write_bytes_per_s_max: float | None = None


class NodePeriodRow(BaseModel):
    """One node's figures from one snapshot, as added to one stored period."""

    resolution_s: int
    bucket_start: datetime
    node_id: str
    samples: int = 1
    vms_sum: int
    vms_max: int
    memory_used_mib_sum: int
    memory_used_mib_max: int
    memory_capacity_mib: int | None
    cpu_pct_sum: float | None = None
    cpu_pct_max: float | None = None
    cpus: int | None = None
