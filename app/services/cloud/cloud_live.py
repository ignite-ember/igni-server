"""The live view of the cloud: the gateway's snapshot laid over the producers igni server knows.

The gateway sends only the VMs that are not asleep; every other active
producer of the organisation is shown asleep. A VM it says is paused (or,
before Fleet 0.1.8, suspending) is asleep too: awake means running.
Positions never depend on state: producers are sorted by kind, then name,
then id. The first snapshot of each minute also goes into the usage
history (`app/services/cloud/cloud_usage.py`).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
import logging

from sqlalchemy.exc import SQLAlchemyError

from app.api.base_v1.schema.cloud_live import (
    AwakeState,
    CloudLiveAck,
    CloudLiveReport,
    CloudLiveSummary,
    LiveNode,
    LiveProducer,
    LiveVm,
    LiveWaiter,
    OrgCloudLive,
    OrgUnstartable,
    OrgWaiter,
    UnstartableVms,
    UsageFigure,
)
from app.db.redis.cloud_live import CloudLiveStore
from app.db.sql.awake_time import AwakeTimeDB
from app.db.sql.capacity_limits import CapacityLimitsDB
from app.db.sql.cloud_roster import CloudRosterDB, RosterProducer
from app.observability.meters import IgniMeters
from app.services.cloud.capacity_enforcement import CapacityEnforcementCheck
from app.services.cloud.cloud_usage import CloudUsage

logger = logging.getLogger(__name__)

#: A snapshot older than this many of its intervals is shown as "last seen".
STALE_AFTER_INTERVALS = 3
#: The interval shown before any snapshot says its own.
DEFAULT_INTERVAL_S = 5
#: CPU, in per cent of one vCPU, from which a VM reported `running` is shown working (the gateway's own rule).
WORKING_CPU_PCT = 5.0
#: What a gateway says of a VM paused in memory: asleep.
_PAUSED = ('paused', 'suspending')

_KIND_ORDER = {'person': 0, 'app': 1, 'space': 2}
#: What a wake waiting for memory is told; never a node or a figure.
MEMORY_DETAIL = 'The servers have no room for a workspace of this size right now.'


class CloudLive:
    """Keeps the newest snapshot; shows one organisation's part of it."""

    def __init__(
        self,
        *,
        store: CloudLiveStore | None = None,
        roster: CloudRosterDB | None = None,
        awake_time: AwakeTimeDB | None = None,
        usage: CloudUsage | None = None,
        capacity: CapacityLimitsDB | None = None,
    ) -> None:
        self._store = store or CloudLiveStore()
        self._roster = roster or CloudRosterDB()
        self._awake_time = awake_time or AwakeTimeDB()
        self._usage = usage or CloudUsage(roster=self._roster)
        self._capacity = capacity or CapacityLimitsDB()

    async def report(self, snapshot: CloudLiveReport) -> CloudLiveAck:
        """Keep the snapshot; the first of its minute also goes into the usage history."""
        replaced = await self._store.replace(snapshot)
        if replaced.recorded:
            IgniMeters().cloud_snapshot(
                snapshot, fresh_for=timedelta(seconds=STALE_AFTER_INTERVALS * snapshot.interval_s)
            )
        if replaced.new_minute:
            try:
                await self._usage.record(snapshot)
            except SQLAlchemyError:
                # The live view must not fail for want of history: the minute is lost, and said so.
                logger.exception('The usage history could not record the snapshot taken at %s', snapshot.taken_at)
        return CloudLiveAck(taken_at=snapshot.taken_at, recorded=replaced.recorded)

    async def for_org(self, org_id: str, *, with_nodes: bool, now: datetime) -> OrgCloudLive:
        snapshot = await self._store.latest()
        awake = [vm for vm in snapshot.vms if vm.org_id == org_id] if snapshot else []
        waiters = [waiter for waiter in snapshot.waiting if waiter.org_id == org_id] if snapshot else []
        spaces = [vm.producer_id for vm in awake if vm.kind == 'space']
        spaces += [waiter.producer_id for waiter in waiters if waiter.kind == 'space']
        roster = await self._roster.producers(org_id, spaces=spaces)
        producers = self.laid_over(roster, awake)
        waiting = self.waiting(roster, waiters, with_detail=with_nodes)
        today: date = now.date()
        seconds_today = (await self._awake_time.total(org_id=org_id, first=today, last=today)).seconds
        interval = snapshot.interval_s if snapshot else DEFAULT_INTERVAL_S
        age = max((now - snapshot.taken_at).total_seconds(), 0.0) if snapshot else None
        nodes = snapshot.nodes if snapshot and with_nodes else []
        capacities = [node.memory_capacity_mib for node in nodes if node.memory_capacity_mib is not None]
        return OrgCloudLive(
            reported_at=snapshot.taken_at if snapshot else None,
            stale=age is None or age > STALE_AFTER_INTERVALS * interval,
            interval_s=interval,
            summary=CloudLiveSummary(
                awake=sum(1 for producer in producers if producer.state != 'asleep'),
                producers_total=len(producers),
                memory_used_mib=sum(producer.memory_used_mib or 0 for producer in producers),
                memory_capacity_mib=sum(capacities) if with_nodes and capacities else None,
                awake_seconds_today=seconds_today,
                waiting=len(waiting),
            ),
            figures=self.figures(awake, snapshot.nodes if snapshot else []),
            producers=producers,
            nodes=nodes,
            waiting=waiting,
            capacity_enforced=CapacityEnforcementCheck.of(snapshot, revision=await self._capacity.revision()).enforced,
            unstartable=self.unstartable(snapshot.unstartable if snapshot else [], org_id, with_nodes=with_nodes),
        )

    @staticmethod
    def unstartable(entries: list[UnstartableVms], org_id: str, *, with_nodes: bool) -> list[OrgUnstartable]:
        """Its suspended VMs that will not start: per node and image for a super admin, per image otherwise."""
        counts: dict[tuple[str | None, str], int] = {}
        for entry in entries:
            if entry.org_id == org_id:
                ident = (entry.node_id if with_nodes else None, entry.image)
                counts[ident] = counts.get(ident, 0) + entry.count
        return [
            OrgUnstartable(node_id=node_id, image=image, count=count)
            for (node_id, image), count in sorted(counts.items(), key=lambda item: (item[0][0] or '', item[0][1]))
        ]

    @staticmethod
    def waiting(roster: list[RosterProducer], waiters: list[LiveWaiter], *, with_detail: bool) -> list[OrgWaiter]:
        """Each wake waiting for room, oldest first, named as the producers are; the node's words for super admins."""
        named = {(producer.producer_kind, producer.producer_id): producer for producer in roster}
        shown: list[OrgWaiter] = []
        for waiter in sorted(waiters, key=lambda w: (w.since, w.producer_id)):
            producer = named.get((waiter.kind, waiter.producer_id))
            shown.append(
                OrgWaiter(
                    org_id=waiter.org_id,
                    producer_id=waiter.producer_id,
                    kind=waiter.kind,
                    name=producer.name if producer else waiter.producer_id,
                    user_id=waiter.producer_id if waiter.kind == 'person' else None,
                    app_id=waiter.app_id,
                    profile_id=waiter.profile_id,
                    profile=producer.profile_name if producer and producer.profile_name else waiter.profile_id,
                    wake_class=waiter.wake_class,
                    reason=waiter.reason,
                    blocked_by=waiter.blocked_by,
                    position=waiter.position,
                    limit=waiter.limit,
                    running=waiter.running,
                    priority=waiter.priority,
                    level=waiter.level,
                    since=waiter.since,
                    eta_s=waiter.eta_s,
                    interactive=waiter.interactive,
                    detail_text=MEMORY_DETAIL if waiter.reason == 'memory' else None,
                    detail=waiter.detail if with_detail else None,
                )
            )
        return shown

    @staticmethod
    def figures(vms: list[LiveVm], nodes: list[LiveNode]) -> list[UsageFigure]:
        """CPU and memory always; traffic and disk space when the Fleet that sent the snapshot reports them.

        A Fleet that reports a node's CPU reports traffic too, and one that
        reports a node's disks measures its VMs' disks: an organisation with
        nothing awake still learns what its Fleet reports.
        """
        fleet_reports = any(node.cpu_pct is not None for node in nodes)
        figures: list[UsageFigure] = ['cpu', 'memory']
        if fleet_reports or any(vm.network_in_bytes_per_s is not None for vm in vms):
            figures.append('network')
        if fleet_reports or any(vm.disk_read_bytes_per_s is not None for vm in vms):
            figures.append('disk')
        if any(node.disks is not None for node in nodes) or any(vm.disks is not None for vm in vms):
            figures.append('disk_space')
        return figures

    @staticmethod
    def laid_over(roster: list[RosterProducer], awake: list[LiveVm]) -> list[LiveProducer]:
        """Each producer once, its live use where the snapshot has it, in a stable order."""
        live: dict[tuple[str, str], LiveVm] = {(vm.kind, vm.producer_id): vm for vm in awake}
        shown: dict[tuple[str, str], LiveProducer] = {}
        for producer in roster:
            ident = (producer.producer_kind, producer.producer_id)
            shown[ident] = CloudLive._producer(producer, live.get(ident))
        for ident, vm in live.items():
            if ident not in shown:
                # Awake though the feed no longer lists it active: still using a node, so still shown.
                bare = RosterProducer(producer_kind=vm.kind, producer_id=vm.producer_id, name=vm.producer_id)
                shown[ident] = CloudLive._producer(bare, vm)
        return sorted(shown.values(), key=lambda p: (_KIND_ORDER.get(p.kind, 9), p.name.casefold(), p.producer_id))

    @staticmethod
    def _awake_state(vm: LiveVm) -> AwakeState:
        """What a VM the gateway calls `running` is shown as; any other awake state as it is."""
        if vm.state == 'running':
            return 'working' if (vm.cpu_pct or 0.0) >= WORKING_CPU_PCT else 'idle'
        return vm.state  # type: ignore[return-value]

    @staticmethod
    def _producer(producer: RosterProducer, vm: LiveVm | None) -> LiveProducer:
        paused = vm is not None and vm.state in _PAUSED
        live = None if paused else vm
        return LiveProducer(
            producer_id=producer.producer_id,
            kind=producer.producer_kind,  # type: ignore[arg-type]
            name=producer.name,
            user_id=producer.producer_id if producer.producer_kind == 'person' else None,
            state=CloudLive._awake_state(live) if live else 'asleep',
            paused=paused,
            awake_since=live.awake_since if live else None,
            profile=producer.profile_name,
            node_id=vm.node_id if vm else None,
            cpu_pct=live.cpu_pct if live else None,
            memory_used_mib=live.memory_used_mib if live else None,
            memory_ceiling_mib=producer.memory_ceiling_mib or (live.memory_limit_mib if live else None),
            network_in_bytes_per_s=live.network_in_bytes_per_s if live else None,
            network_out_bytes_per_s=live.network_out_bytes_per_s if live else None,
            disk_read_bytes_per_s=live.disk_read_bytes_per_s if live else None,
            disk_write_bytes_per_s=live.disk_write_bytes_per_s if live else None,
            # Disk space does not move while paused: the last measure stands.
            disks=vm.disks if vm else None,
        )
