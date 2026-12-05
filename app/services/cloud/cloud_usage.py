"""The cloud's usage history: one live snapshot a minute kept, and an organisation's part of it read back.

What is kept is what Fleet's gateway reports: each VM's CPU and memory and
its network and disk traffic, each node's VMs and memory against its
capacity and its CPU in use against its CPUs. An organisation's admins
read their own VMs; only a super admin reads the nodes, as in the live view.
A step's figure for a VM is its average over the step, the minutes it was
asleep counting as nothing, beside the peak sampled in it. Traffic and a
node's CPU come only from a Fleet that reports them: a step no sample
reported them in has none, and `figures` names network and disk only when
the range has some.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timedelta, timezone
import math

from app.api.base_v1.schema.cloud_live import CloudLiveReport, UsageFigure
from app.api.base_v1.schema.cloud_usage import (
    CloudUsageHistory,
    NodeUsagePoint,
    NodeUsageSeries,
    VmUsagePoint,
    VmUsageSeries,
)
from app.config import settings
from app.db.sql.cloud_roster import CloudRosterDB
from app.db.sql.cloud_usage import CloudUsageDB, COARSE_S, FINE_S, period_start
from app.db.sql.schemas.cloud_usage import NodeStepRow, UsageWindow, VmStepRow
from app.services.cloud.cloud_usage_errors import UsageRangeInvalid

#: The steps a reader may ask for, in seconds.
STEPS = (60, 300, 900, 1800, 3600, 7200, 21600, 86400)
#: The most points one read returns per series.
MAX_POINTS = 1440
#: The most points a read with no step asked for is given.
AUTO_POINTS = 360
#: The range read when none is asked for.
DEFAULT_RANGE = timedelta(hours=24)

_KIND_ORDER = {'person': 0, 'app': 1, 'space': 2}


class CloudUsage:
    """Records sampled snapshots, reads an organisation's history, and applies its retention."""

    def __init__(
        self,
        *,
        usage: CloudUsageDB | None = None,
        roster: CloudRosterDB | None = None,
        fine_hours: Callable[[], int] = lambda: settings.cloud_usage_fine_hours,
        retention_days: Callable[[], int] = lambda: settings.cloud_usage_retention_days,
    ) -> None:
        self._usage = usage or CloudUsageDB()
        self._roster = roster or CloudRosterDB()
        self._fine_hours = fine_hours
        self._retention_days = retention_days

    async def record(self, snapshot: CloudLiveReport) -> int:
        """Add a snapshot to the history; returns the VMs recorded."""
        return await self._usage.record(taken_at=snapshot.taken_at, vms=snapshot.vms, nodes=snapshot.nodes)

    async def prune(self, *, now: datetime) -> int:
        """Delete the minute points past their hours and the rest past their days; returns the rows."""
        return await self._usage.prune(fine_hours=self._fine_hours(), coarse_days=self._retention_days(), now=now)

    def window(self, *, start: datetime | None, end: datetime | None, step_s: int | None, now: datetime) -> UsageWindow:
        """The stored period, aligned range and step a read uses; raises `UsageRangeInvalid`."""
        end = self._utc(end) if end else now
        start = self._utc(start) if start else end - DEFAULT_RANGE
        if end <= start:
            raise UsageRangeInvalid('`to` must be after `from`')
        longest = timedelta(days=self._retention_days())
        if end - start > longest:
            raise UsageRangeInvalid(f'a range is at most {longest.days} days, as long as the history is kept')
        fine_since = now - timedelta(hours=self._fine_hours())
        seconds = (end - start).total_seconds()
        if step_s is None:
            step_s = next(
                (s for s in STEPS if math.ceil(seconds / s) <= AUTO_POINTS and (s >= COARSE_S or start >= fine_since)),
                STEPS[-1],
            )
        elif step_s not in STEPS:
            raise UsageRangeInvalid(f'`step` is one of {", ".join(str(s) for s in STEPS)} seconds')
        if math.ceil(seconds / step_s) > MAX_POINTS:
            raise UsageRangeInvalid(f'at most {MAX_POINTS} points: ask for a longer step')
        if step_s < COARSE_S and start < fine_since:
            hours = self._fine_hours()
            raise UsageRangeInvalid(
                f'points under {COARSE_S} seconds are kept {hours} hours: ask for a step of {COARSE_S} or more'
            )
        return UsageWindow(
            resolution_s=FINE_S if step_s < COARSE_S else COARSE_S,
            start=period_start(start, step_s),
            end=end,
            step_s=step_s,
        )

    async def for_org(self, org_id: str, *, window: UsageWindow, with_nodes: bool) -> CloudUsageHistory:
        """The organisation's VMs over the window, and every node when `with_nodes`."""
        samples = {row.at: row.samples for row in await self._usage.step_samples(window)}
        by_vm: dict[tuple[str, str], list[VmStepRow]] = {}
        for row in await self._usage.vm_steps(window, org_id=org_id):
            by_vm.setdefault((row.producer_kind, row.producer_id), []).append(row)
        spaces = [producer_id for kind, producer_id in by_vm if kind == 'space']
        names = {
            (producer.producer_kind, producer.producer_id): producer.name
            for producer in await self._roster.producers(org_id, spaces=spaces)
        }
        vms = [
            VmUsageSeries(
                org_id=org_id,
                kind=kind,  # type: ignore[arg-type]
                producer_id=producer_id,
                name=names.get((kind, producer_id), producer_id),
                points=[self._vm_point(row, samples) for row in rows],
            )
            for (kind, producer_id), rows in by_vm.items()
        ]
        vms.sort(key=lambda s: (_KIND_ORDER.get(s.kind, 9), s.name.casefold(), s.producer_id))
        nodes: list[NodeUsageSeries] = []
        if with_nodes:
            by_node: dict[str, list[NodeStepRow]] = {}
            for node_row in await self._usage.node_steps(window):
                by_node.setdefault(node_row.node_id, []).append(node_row)
            nodes = [
                NodeUsageSeries(node_id=node_id, points=[self._node_point(row, samples) for row in rows])
                for node_id, rows in sorted(by_node.items())
            ]
        return CloudUsageHistory(
            start=window.start,
            end=window.end,
            step_s=window.step_s,
            resolution_s=window.resolution_s,
            times=self._times(window),
            figures=self._figures(vms, nodes),
            vms=vms,
            nodes=nodes,
        )

    @staticmethod
    def _figures(vms: list[VmUsageSeries], nodes: list[NodeUsageSeries]) -> list[UsageFigure]:
        """CPU and memory always; network and disk when a point in the range has them.

        A node's CPU comes from the same Fleet as the traffic: a super admin's
        range with nodes reporting it but no VM of the organisation in it has
        traffic that is reported, and nothing.
        """
        points = [point for series in vms for point in series.points]
        fleet_reports = any(point.cpu_pct is not None for series in nodes for point in series.points)
        figures: list[UsageFigure] = ['cpu', 'memory']
        if fleet_reports or any(p.network_in_bytes_per_s is not None for p in points):
            figures.append('network')
        if fleet_reports or any(p.disk_read_bytes_per_s is not None for p in points):
            figures.append('disk')
        return figures

    @staticmethod
    def _utc(moment: datetime) -> datetime:
        return moment.replace(tzinfo=timezone.utc) if moment.tzinfo is None else moment.astimezone(timezone.utc)

    @staticmethod
    def _times(window: UsageWindow) -> list[datetime]:
        step = timedelta(seconds=window.step_s)
        times, at = [], window.start
        while at < window.end:
            times.append(at)
            at += step
        return times

    @staticmethod
    def _vm_point(row: VmStepRow, samples: dict[datetime, int]) -> VmUsagePoint:
        taken = max(samples.get(row.at, 0), 1)
        return VmUsagePoint(
            at=row.at,
            cpu_pct=round(row.cpu_pct_sum / taken, 2),
            cpu_pct_peak=round(row.cpu_pct_max, 2),
            memory_mib=round(row.memory_used_mib_sum / taken, 1),
            memory_mib_peak=row.memory_used_mib_max,
            node_id=row.node_id,
            network_in_bytes_per_s=CloudUsage._average(row.network_in_bytes_per_s_sum, taken),
            network_in_bytes_per_s_peak=CloudUsage._peak(row.network_in_bytes_per_s_max),
            network_out_bytes_per_s=CloudUsage._average(row.network_out_bytes_per_s_sum, taken),
            network_out_bytes_per_s_peak=CloudUsage._peak(row.network_out_bytes_per_s_max),
            disk_read_bytes_per_s=CloudUsage._average(row.disk_read_bytes_per_s_sum, taken),
            disk_read_bytes_per_s_peak=CloudUsage._peak(row.disk_read_bytes_per_s_max),
            disk_write_bytes_per_s=CloudUsage._average(row.disk_write_bytes_per_s_sum, taken),
            disk_write_bytes_per_s_peak=CloudUsage._peak(row.disk_write_bytes_per_s_max),
        )

    @staticmethod
    def _average(total: float | None, taken: int) -> float | None:
        """A figure's average over a step's samples, asleep counting as nothing; null when none reported it."""
        return None if total is None else round(total / taken, 1)

    @staticmethod
    def _peak(peak: float | None) -> float | None:
        return None if peak is None else round(peak, 1)

    @staticmethod
    def _node_point(row: NodeStepRow, samples: dict[datetime, int]) -> NodeUsagePoint:
        taken = max(samples.get(row.at, 0), 1)
        return NodeUsagePoint(
            at=row.at,
            vms=round(row.vms_sum / taken, 2),
            memory_used_mib=round(row.memory_used_mib_sum / taken, 1),
            memory_used_mib_peak=row.memory_used_mib_max,
            memory_capacity_mib=row.memory_capacity_mib,
            cpu_pct=None if row.cpu_pct_sum is None else round(row.cpu_pct_sum / taken, 2),
            cpu_pct_peak=None if row.cpu_pct_max is None else round(row.cpu_pct_max, 2),
            cpus=row.cpus,
        )
