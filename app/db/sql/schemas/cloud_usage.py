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


class NodeStepRow(BaseModel):
    """One node's sums and peaks over one step."""

    at: datetime
    node_id: str
    vms_sum: int
    memory_used_mib_sum: int
    memory_used_mib_max: int
    memory_capacity_mib: int | None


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
