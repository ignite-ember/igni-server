"""The cloud's usage history on the shared plane: sampled snapshots summed into minute and fifteen-minute periods.

A figure an older Fleet does not report (a VM's traffic, a node's CPU) is
stored as null, and stays null in a period until a sample reports it.

Downsampled on write: each sampled snapshot is added to its minute period
and to its fifteen-minute period at once, so the coarse points exist from
the start and nothing has to fold the fine ones before they are deleted.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import ColumnElement, delete, func, select
from sqlalchemy.dialects.postgresql import insert

from app.api.base_v1.schema.cloud_live import LiveNode, LiveVm
from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.cloud_node_usage import CloudNodeUsage
from app.db.sql.models.cloud_usage_bucket import CloudUsageBucket
from app.db.sql.models.cloud_vm_usage import CloudVmUsage
from app.db.sql.models.organization import Organization
from app.db.sql.schemas.cloud_usage import (
    NodePeriodRow,
    NodeStepRow,
    StepSamples,
    UsageWindow,
    VmPeriodRow,
    VmStepRow,
)
from app.utils.singleton import SingletonMeta

#: The stored periods: a minute, and fifteen minutes.
FINE_S = 60
COARSE_S = 900
#: Rows per INSERT, well inside Postgres's limit on bound parameters.
_CHUNK = 1000
#: Each VM's traffic, in bytes a second: a `<rate>_sum` and a `<rate>_max` column each.
VM_RATES = ('network_in_bytes_per_s', 'network_out_bytes_per_s', 'disk_read_bytes_per_s', 'disk_write_bytes_per_s')
_RATE_SUMS = tuple(f'{rate}_sum' for rate in VM_RATES)
_RATE_PEAKS = tuple(f'{rate}_max' for rate in VM_RATES)


def period_start(moment: datetime, resolution_s: int) -> datetime:
    """The start of the `resolution_s` period, in UTC, that `moment` falls in."""
    epoch = int(moment.timestamp())
    return datetime.fromtimestamp(epoch - epoch % resolution_s, tz=timezone.utc)


class CloudUsageDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Writes sampled snapshots, reads them back per step, and deletes what retention no longer keeps."""

    async def record(self, *, taken_at: datetime, vms: Sequence[LiveVm], nodes: Sequence[LiveNode]) -> int:
        """Add one snapshot to its minute and fifteen-minute periods; returns the VMs recorded.

        A VM of an organisation igni server does not know is skipped.
        """
        latest_vm: dict[tuple[str, str, str], LiveVm] = {(vm.org_id, vm.kind, vm.producer_id): vm for vm in vms}
        latest_node: dict[str, LiveNode] = {node.node_id: node for node in nodes}
        async with self.session_scope() as session:
            wanted = sorted({org_id for org_id, _, _ in latest_vm})
            known = (
                set((await session.scalars(select(Organization.id).where(Organization.id.in_(wanted)))).all())
                if wanted
                else set()
            )
            kept = [vm for ident, vm in latest_vm.items() if ident[0] in known]
            for resolution in (FINE_S, COARSE_S):
                start = period_start(taken_at, resolution)
                bucket = insert(CloudUsageBucket).values(resolution_s=resolution, bucket_start=start, samples=1)
                await session.execute(
                    bucket.on_conflict_do_update(
                        index_elements=[CloudUsageBucket.resolution_s, CloudUsageBucket.bucket_start],
                        set_={'samples': CloudUsageBucket.samples + 1},
                    )
                )
                vm_rows = [self._vm_row(vm, resolution=resolution, start=start) for vm in kept]
                for offset in range(0, len(vm_rows), _CHUNK):
                    await session.execute(self._vm_upsert(vm_rows[offset : offset + _CHUNK]))
                node_rows = [self._node_row(node, resolution=resolution, start=start) for node in latest_node.values()]
                for offset in range(0, len(node_rows), _CHUNK):
                    await session.execute(self._node_upsert(node_rows[offset : offset + _CHUNK]))
        return len(kept)

    @staticmethod
    def _vm_row(vm: LiveVm, *, resolution: int, start: datetime) -> VmPeriodRow:
        cpu = vm.cpu_pct or 0.0
        memory = vm.memory_used_mib or 0
        return VmPeriodRow(
            resolution_s=resolution,
            bucket_start=start,
            org_id=vm.org_id,
            producer_kind=vm.kind,
            producer_id=vm.producer_id,
            node_id=vm.node_id,
            cpu_pct_sum=cpu,
            cpu_pct_max=cpu,
            memory_used_mib_sum=memory,
            memory_used_mib_max=memory,
            memory_limit_mib=vm.memory_limit_mib,
            network_in_bytes_per_s_sum=vm.network_in_bytes_per_s,
            network_in_bytes_per_s_max=vm.network_in_bytes_per_s,
            network_out_bytes_per_s_sum=vm.network_out_bytes_per_s,
            network_out_bytes_per_s_max=vm.network_out_bytes_per_s,
            disk_read_bytes_per_s_sum=vm.disk_read_bytes_per_s,
            disk_read_bytes_per_s_max=vm.disk_read_bytes_per_s,
            disk_write_bytes_per_s_sum=vm.disk_write_bytes_per_s,
            disk_write_bytes_per_s_max=vm.disk_write_bytes_per_s,
        )

    @staticmethod
    def _vm_upsert(rows: list[VmPeriodRow]) -> Any:
        statement = insert(CloudVmUsage).values([row.model_dump() for row in rows])
        new = statement.excluded
        return statement.on_conflict_do_update(
            constraint='pk_cloud_vm_usage',
            set_={
                'node_id': func.coalesce(new.node_id, CloudVmUsage.node_id),
                'samples': CloudVmUsage.samples + 1,
                'cpu_pct_sum': CloudVmUsage.cpu_pct_sum + new.cpu_pct_sum,
                'cpu_pct_max': func.greatest(CloudVmUsage.cpu_pct_max, new.cpu_pct_max),
                'memory_used_mib_sum': CloudVmUsage.memory_used_mib_sum + new.memory_used_mib_sum,
                'memory_used_mib_max': func.greatest(CloudVmUsage.memory_used_mib_max, new.memory_used_mib_max),
                'memory_limit_mib': func.coalesce(new.memory_limit_mib, CloudVmUsage.memory_limit_mib),
                **{column: CloudUsageDB._sum(getattr(CloudVmUsage, column), new[column]) for column in _RATE_SUMS},
                **{column: func.greatest(getattr(CloudVmUsage, column), new[column]) for column in _RATE_PEAKS},
            },
        )

    @staticmethod
    def _sum(held: Any, new: Any) -> Any:
        """A sum of the samples that reported a figure: null until one has, then never null again."""
        return func.coalesce(held + new, held, new)

    @staticmethod
    def _node_row(node: LiveNode, *, resolution: int, start: datetime) -> NodePeriodRow:
        return NodePeriodRow(
            resolution_s=resolution,
            bucket_start=start,
            node_id=node.node_id,
            vms_sum=node.vms,
            vms_max=node.vms,
            memory_used_mib_sum=node.memory_used_mib,
            memory_used_mib_max=node.memory_used_mib,
            memory_capacity_mib=node.memory_capacity_mib,
            cpu_pct_sum=node.cpu_pct,
            cpu_pct_max=node.cpu_pct,
            cpus=node.cpus,
        )

    @staticmethod
    def _node_upsert(rows: list[NodePeriodRow]) -> Any:
        statement = insert(CloudNodeUsage).values([row.model_dump() for row in rows])
        new = statement.excluded
        return statement.on_conflict_do_update(
            constraint='pk_cloud_node_usage',
            set_={
                'samples': CloudNodeUsage.samples + 1,
                'vms_sum': CloudNodeUsage.vms_sum + new.vms_sum,
                'vms_max': func.greatest(CloudNodeUsage.vms_max, new.vms_max),
                'memory_used_mib_sum': CloudNodeUsage.memory_used_mib_sum + new.memory_used_mib_sum,
                'memory_used_mib_max': func.greatest(CloudNodeUsage.memory_used_mib_max, new.memory_used_mib_max),
                'memory_capacity_mib': func.greatest(CloudNodeUsage.memory_capacity_mib, new.memory_capacity_mib),
                'cpu_pct_sum': CloudUsageDB._sum(CloudNodeUsage.cpu_pct_sum, new.cpu_pct_sum),
                'cpu_pct_max': func.greatest(CloudNodeUsage.cpu_pct_max, new.cpu_pct_max),
                'cpus': func.greatest(CloudNodeUsage.cpus, new.cpus),
            },
        )

    @staticmethod
    def _step(column: Any, step_s: int) -> ColumnElement[datetime]:
        """The start of the step a period falls in, steps counted from the epoch in UTC."""
        epoch = func.extract('epoch', column)
        return func.to_timestamp(func.floor(epoch / step_s) * step_s).label('at')

    async def step_samples(self, window: UsageWindow) -> list[StepSamples]:
        """The snapshots sampled in each step of the window that has any."""
        at = self._step(CloudUsageBucket.bucket_start, window.step_s)
        statement = (
            select(at, func.sum(CloudUsageBucket.samples))
            .where(
                CloudUsageBucket.resolution_s == window.resolution_s,
                CloudUsageBucket.bucket_start >= window.start,
                CloudUsageBucket.bucket_start < window.end,
            )
            .group_by(at)
            .order_by(at)
        )
        async with self.session_scope() as session:
            rows = (await session.execute(statement)).all()
        return [StepSamples(at=row[0].astimezone(timezone.utc), samples=int(row[1])) for row in rows]

    async def vm_steps(self, window: UsageWindow, *, org_id: str) -> list[VmStepRow]:
        """Each of one organisation's VMs per step of the window: sums and peaks, oldest first."""
        at = self._step(CloudVmUsage.bucket_start, window.step_s)
        statement = (
            select(
                at,
                CloudVmUsage.producer_kind,
                CloudVmUsage.producer_id,
                func.max(CloudVmUsage.node_id),
                func.sum(CloudVmUsage.cpu_pct_sum),
                func.max(CloudVmUsage.cpu_pct_max),
                func.sum(CloudVmUsage.memory_used_mib_sum),
                func.max(CloudVmUsage.memory_used_mib_max),
                *[func.sum(getattr(CloudVmUsage, column)) for column in _RATE_SUMS],
                *[func.max(getattr(CloudVmUsage, column)) for column in _RATE_PEAKS],
            )
            .where(
                CloudVmUsage.org_id == org_id,
                CloudVmUsage.resolution_s == window.resolution_s,
                CloudVmUsage.bucket_start >= window.start,
                CloudVmUsage.bucket_start < window.end,
            )
            .group_by(at, CloudVmUsage.producer_kind, CloudVmUsage.producer_id)
            .order_by(at)
        )
        async with self.session_scope() as session:
            rows = (await session.execute(statement)).all()
        return [
            VmStepRow(
                at=row[0].astimezone(timezone.utc),
                org_id=org_id,
                producer_kind=row[1],
                producer_id=row[2],
                node_id=row[3],
                cpu_pct_sum=float(row[4]),
                cpu_pct_max=float(row[5]),
                memory_used_mib_sum=int(row[6]),
                memory_used_mib_max=int(row[7]),
                **dict(zip(_RATE_SUMS + _RATE_PEAKS, row[8:], strict=True)),
            )
            for row in rows
        ]

    async def node_steps(self, window: UsageWindow) -> list[NodeStepRow]:
        """Each node per step of the window: sums and peaks, oldest first."""
        at = self._step(CloudNodeUsage.bucket_start, window.step_s)
        statement = (
            select(
                at,
                CloudNodeUsage.node_id,
                func.sum(CloudNodeUsage.vms_sum),
                func.sum(CloudNodeUsage.memory_used_mib_sum),
                func.max(CloudNodeUsage.memory_used_mib_max),
                func.max(CloudNodeUsage.memory_capacity_mib),
                func.sum(CloudNodeUsage.cpu_pct_sum),
                func.max(CloudNodeUsage.cpu_pct_max),
                func.max(CloudNodeUsage.cpus),
            )
            .where(
                CloudNodeUsage.resolution_s == window.resolution_s,
                CloudNodeUsage.bucket_start >= window.start,
                CloudNodeUsage.bucket_start < window.end,
            )
            .group_by(at, CloudNodeUsage.node_id)
            .order_by(at)
        )
        async with self.session_scope() as session:
            rows = (await session.execute(statement)).all()
        return [
            NodeStepRow(
                at=row[0].astimezone(timezone.utc),
                node_id=row[1],
                vms_sum=int(row[2]),
                memory_used_mib_sum=int(row[3]),
                memory_used_mib_max=int(row[4]),
                memory_capacity_mib=row[5],
                cpu_pct_sum=row[6],
                cpu_pct_max=row[7],
                cpus=row[8],
            )
            for row in rows
        ]

    async def prune(self, *, fine_hours: int, coarse_days: int, now: datetime) -> int:
        """Delete minute periods older than `fine_hours` and the rest older than `coarse_days`; returns the rows."""
        cutoffs = ((FINE_S, now - timedelta(hours=fine_hours)), (COARSE_S, now - timedelta(days=coarse_days)))
        removed = 0
        async with self.session_scope() as session:
            for model in (CloudVmUsage, CloudNodeUsage, CloudUsageBucket):
                for resolution, cutoff in cutoffs:
                    result = await session.execute(
                        delete(model).where(model.resolution_s == resolution, model.bucket_start < cutoff)
                    )
                    removed += int(result.rowcount or 0)  # type: ignore[attr-defined]
        return removed
