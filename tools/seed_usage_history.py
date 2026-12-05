"""Fill a day of plausible cloud usage history for the producers a database already has. Development only.

For a demo stack, so the portal's Cloud workspaces · Usage tab has
something to show before a gateway has reported for a day. Every active
person and app with a cloud workspace (the producers feed) gets a VM that
wakes in working hours, with CPU, memory and network and disk traffic that
rise and fall; the VMs are spread over two nodes of 32 GiB and 16 CPUs. Each minute goes through the same
`CloudUsageDB.record` the live report uses, so the minute and fifteen-minute
points are what a real day would leave.

Run from the repository root, against the database `.env` points at::

    APP_ENV=dev python tools/seed_usage_history.py                 # every organisation, the last 24 hours
    APP_ENV=dev python tools/seed_usage_history.py --org <org_id> --hours 6

It refuses unless `APP_ENV=dev`. Running it twice adds to the same minutes,
which doubles their figures: clear `cloud_vm_usage`, `cloud_node_usage` and
`cloud_usage_buckets` first to start again.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timedelta, timezone
import math
from pathlib import Path
import random
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.api.base_v1.schema.cloud_live import LiveNode, LiveVm
from app.config import settings
from app.db.sql.cloud_roster import CloudRosterDB, RosterProducer
from app.db.sql.cloud_usage import CloudUsageDB
from app.db.sql.tenant_registry import TenantRegistryDB

NODES = ('node-a', 'node-b')
NODE_CAPACITY_MIB = 32 * 1024
NODE_CPUS = 16
#: The node's own work beside its VMs, in per cent of one CPU.
NODE_OWN_CPU_PCT = 40.0


class DemoVm:
    """One producer's made-up day: when it works, how hard, and how much memory it settles at."""

    def __init__(self, org_id: str, producer: RosterProducer, *, node_id: str, rng: random.Random) -> None:
        self.org_id = org_id
        self.producer = producer
        self.node_id = node_id
        self.ceiling = producer.memory_ceiling_mib or 4096
        self.wakes = rng.uniform(7.0, 10.5)
        self.sleeps = self.wakes + rng.uniform(5.0, 10.0)
        self.effort = rng.uniform(15.0, 140.0)
        self.base_memory = rng.uniform(0.25, 0.55) * self.ceiling
        self.phase = rng.uniform(0, math.tau)
        #: Bytes a second at the top of its wave: most take in more than they send, a few serve.
        self.inflow = rng.uniform(20_000, 2_000_000)
        self.outflow = self.inflow * rng.choice((0.1, 0.3, 2.5))
        self.disk = rng.uniform(50_000, 5_000_000)

    def at(self, moment: datetime, rng: random.Random) -> LiveVm | None:
        """Its figures at `moment`, or None while it is asleep."""
        hour = moment.hour + moment.minute / 60
        if not self.wakes <= hour < self.sleeps:
            return None
        wave = 0.5 + 0.5 * math.sin(hour * 1.7 + self.phase)
        cpu = max(0.0, self.effort * wave + rng.gauss(0, 6))
        memory = min(self.ceiling, self.base_memory * (1 + 0.6 * wave) + rng.gauss(0, 60))
        return LiveVm(
            org_id=self.org_id,
            kind=self.producer.producer_kind,  # type: ignore[arg-type]
            producer_id=self.producer.producer_id,
            state='running',
            node_id=self.node_id,
            cpu_pct=round(cpu, 1),
            memory_used_mib=int(max(memory, 128)),
            memory_limit_mib=self.ceiling,
            network_in_bytes_per_s=self._rate(self.inflow, wave, rng),
            network_out_bytes_per_s=self._rate(self.outflow, wave, rng),
            disk_read_bytes_per_s=self._rate(self.disk, wave**2, rng),
            disk_write_bytes_per_s=self._rate(self.disk * 0.4, wave, rng),
        )

    @staticmethod
    def _rate(top: float, wave: float, rng: random.Random) -> float:
        return round(max(0.0, top * wave * rng.uniform(0.6, 1.4)), 1)


class UsageSeeder:
    """Writes one snapshot a minute for every demo VM over the hours asked for."""

    def __init__(self, *, usage: CloudUsageDB, roster: CloudRosterDB, tenants: TenantRegistryDB) -> None:
        self._usage = usage
        self._roster = roster
        self._tenants = tenants

    async def vms(self, org_ids: list[str], rng: random.Random) -> list[DemoVm]:
        vms: list[DemoVm] = []
        for org_id in org_ids:
            for producer in await self._roster.producers(org_id, spaces=[]):
                vms.append(DemoVm(org_id, producer, node_id=NODES[len(vms) % len(NODES)], rng=rng))
        return vms

    async def seed(self, *, org_id: str | None, hours: int, seed: int) -> int:
        rng = random.Random(seed)
        org_ids = [org_id] if org_id else await self._tenants.active_org_ids()
        vms = await self.vms(org_ids, rng)
        if not vms:
            print('No active producers with a cloud workspace: nothing to seed.')
            return 0
        end = datetime.now(timezone.utc).replace(second=0, microsecond=0)
        moment = end - timedelta(hours=hours)
        minutes = 0
        while moment < end:
            live = [vm for vm in (demo.at(moment, rng) for demo in vms) if vm is not None]
            nodes = [
                LiveNode(
                    node_id=node_id,
                    vms=sum(1 for vm in live if vm.node_id == node_id),
                    memory_used_mib=sum(vm.memory_used_mib or 0 for vm in live if vm.node_id == node_id) + 1024,
                    memory_capacity_mib=NODE_CAPACITY_MIB,
                    cpu_pct=round(sum(vm.cpu_pct or 0 for vm in live if vm.node_id == node_id) + NODE_OWN_CPU_PCT, 1),
                    cpus=NODE_CPUS,
                )
                for node_id in NODES
            ]
            await self._usage.record(taken_at=moment, vms=live, nodes=nodes)
            moment += timedelta(minutes=1)
            minutes += 1
        print(f'Seeded {minutes} minutes for {len(vms)} VMs in {len(org_ids)} organisation(s).')
        return minutes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--org', help='one organisation id; every active organisation when absent')
    parser.add_argument('--hours', type=int, default=24, help='how far back to fill, at most 48 (default 24)')
    parser.add_argument('--seed', type=int, default=7, help='the random seed, for a repeatable day')
    args = parser.parse_args()
    if settings.app_env != 'dev':
        sys.exit('Refusing: this writes made-up usage history, and APP_ENV is not dev.')
    if not 1 <= args.hours <= 48:
        sys.exit('--hours is between 1 and 48.')
    seeder = UsageSeeder(usage=CloudUsageDB(), roster=CloudRosterDB(), tenants=TenantRegistryDB())
    asyncio.run(seeder.seed(org_id=args.org, hours=args.hours, seed=args.seed))


if __name__ == '__main__':
    main()
