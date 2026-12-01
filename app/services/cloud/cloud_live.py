"""The live view of the cloud: the gateway's snapshot laid over the producers igni server knows.

The gateway sends only the VMs that are not asleep; every other active
producer of the organisation is shown asleep. Positions never depend on
state: producers are sorted by kind, then name, then id.
"""

from __future__ import annotations

from datetime import date, datetime

from app.api.base_v1.schema.cloud_live import (
    CloudLiveAck,
    CloudLiveReport,
    CloudLiveSummary,
    LiveProducer,
    LiveVm,
    OrgCloudLive,
)
from app.db.redis.cloud_live import CloudLiveStore
from app.db.sql.awake_time import AwakeTimeDB
from app.db.sql.cloud_roster import CloudRosterDB, RosterProducer

#: A snapshot older than this many of its intervals is shown as "last seen".
STALE_AFTER_INTERVALS = 3
#: The interval shown before any snapshot says its own.
DEFAULT_INTERVAL_S = 5

_KIND_ORDER = {'person': 0, 'app': 1, 'space': 2}


class CloudLive:
    """Keeps the newest snapshot; shows one organisation's part of it."""

    def __init__(
        self,
        *,
        store: CloudLiveStore | None = None,
        roster: CloudRosterDB | None = None,
        awake_time: AwakeTimeDB | None = None,
    ) -> None:
        self._store = store or CloudLiveStore()
        self._roster = roster or CloudRosterDB()
        self._awake_time = awake_time or AwakeTimeDB()

    async def report(self, snapshot: CloudLiveReport) -> CloudLiveAck:
        return CloudLiveAck(taken_at=snapshot.taken_at, recorded=await self._store.replace(snapshot))

    async def for_org(self, org_id: str, *, with_nodes: bool, now: datetime) -> OrgCloudLive:
        snapshot = await self._store.latest()
        awake = [vm for vm in snapshot.vms if vm.org_id == org_id] if snapshot else []
        spaces = [vm.producer_id for vm in awake if vm.kind == 'space']
        producers = self.laid_over(await self._roster.producers(org_id, spaces=spaces), awake)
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
            ),
            producers=producers,
            nodes=nodes,
        )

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
    def _producer(producer: RosterProducer, vm: LiveVm | None) -> LiveProducer:
        return LiveProducer(
            producer_id=producer.producer_id,
            kind=producer.producer_kind,  # type: ignore[arg-type]
            name=producer.name,
            user_id=producer.producer_id if producer.producer_kind == 'person' else None,
            state=vm.state if vm else 'asleep',
            awake_since=vm.awake_since if vm else None,
            profile=producer.profile_name,
            node_id=vm.node_id if vm else None,
            cpu_pct=vm.cpu_pct if vm else None,
            memory_used_mib=vm.memory_used_mib if vm else None,
            memory_ceiling_mib=producer.memory_ceiling_mib or (vm.memory_limit_mib if vm else None),
        )
