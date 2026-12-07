"""The metrics igni server records itself over OTLP: traffic, models, connections, budgets, decisions, the cloud."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import ClassVar

from opentelemetry.metrics import Counter, Meter

from app.api.base_v1.schema.cloud_live import CloudLiveReport
from app.db.sql.schemas.organisation_name import OrganisationName
from app.observability.attributes import TelemetryAttribute as A
from app.observability.gauge_store import GaugeStore
from app.observability.schemas import (
    AttributeValue,
    BudgetReading,
    DecisionRelayReading,
    GaugePoint,
    ModelCallReading,
    UpstreamReading,
)
from app.utils.singleton import SingletonMeta

_MIB = 1024 * 1024
#: How long a connection's name is observed after its last call.
_CONNECTION_NAME_FRESH_FOR = timedelta(hours=24)


class IgniMeters(metaclass=SingletonMeta):
    """The process's instruments; every method does nothing until :meth:`bind` is given a meter."""

    HTTP_BUCKETS: ClassVar[tuple[float, ...]] = (0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0, 120.0)
    WAIT_BUCKETS: ClassVar[tuple[float, ...]] = (
        0.1, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0, 120.0, 300.0, 600.0, 1800.0
    )  # fmt: skip
    MODEL_BUCKETS: ClassVar[tuple[float, ...]] = (
        0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0, 120.0, 300.0, 600.0
    )  # fmt: skip

    def __init__(self) -> None:
        self.gauges = GaugeStore()
        self._bound = False

    @property
    def bound(self) -> bool:
        return self._bound

    def bind(self, meter: Meter) -> None:
        """Create the instruments on ``meter``; from now on each method records."""
        self.gauges.clear()
        self._http = meter.create_histogram(
            'http.server.request.duration',
            unit='s',
            description='Time to serve a request, by method, route template and status code.',
            explicit_bucket_boundaries_advisory=list(self.HTTP_BUCKETS),
        )
        self._queue_wait = meter.create_histogram(
            'igni.chat.queue.wait',
            unit='s',
            description='How long a model request waited for a slot, by organisation.',
            explicit_bucket_boundaries_advisory=list(self.WAIT_BUCKETS),
        )
        self._model_requests = meter.create_counter(
            'igni.model.requests', unit='{request}', description='Model requests that ended, as billed.'
        )
        self._model_tokens = meter.create_counter(
            'igni.model.tokens', unit='{token}', description='Model tokens as the provider billed them, by type.'
        )
        self._cache_tokens = meter.create_counter(
            'igni.model.cache.tokens',
            unit='{token}',
            description='Prompt tokens read from or written to the provider’s prompt cache; part of the input.',
        )
        self._model_duration = meter.create_histogram(
            'igni.model.request.duration',
            unit='s',
            description='Time from the request reaching igni server to its last token.',
            explicit_bucket_boundaries_advisory=list(self.MODEL_BUCKETS),
        )
        self._upstream = meter.create_histogram(
            'igni.upstream.request.duration',
            unit='s',
            description='Time until a model connection answered with a status, or failed.',
            explicit_bucket_boundaries_advisory=list(self.MODEL_BUCKETS),
        )
        self._budget_refusals = meter.create_counter(
            'igni.budget.refusals', unit='{request}', description='Requests refused because a usage budget was spent.'
        )
        self._decisions = meter.create_histogram(
            'igni.decisions.relay.duration',
            unit='s',
            description='Calls relayed to the decisions service, and how long they took.',
            explicit_bucket_boundaries_advisory=list(self.MODEL_BUCKETS),
        )
        for name, unit, description in (
            ('igni.budget.utilization', '1', 'Use of a budget in its current window, as a share of its limit.'),
            ('igni.cloud.vms', '{vm}', 'VMs the Fleet gateway reports, by organisation, kind and state.'),
            ('igni.cloud.vm.memory.usage', 'By', 'Memory the reported VMs use, by organisation and kind.'),
            ('igni.cloud.node.vms', '{vm}', 'VMs on each node.'),
            ('igni.cloud.node.memory.usage', 'By', 'Memory in use on each node.'),
            ('igni.cloud.node.memory.limit', 'By', 'Memory each node can give its VMs.'),
            (
                'igni.cloud.vm.network.io.rate',
                'By/s',
                'Network traffic of the reported VMs, by organisation, kind and direction (receive is into the VMs).',
            ),
            (
                'igni.cloud.vm.disk.io.rate',
                'By/s',
                'Disk traffic of the reported VMs, by organisation, kind and direction.',
            ),
            (
                'igni.cloud.vm.disk.usage',
                'By',
                'Disk space the reported VMs use on their own disks, by organisation, kind and disk (volume: what the '
                'guest filesystem uses; memory: the state the node holds). Shared read-only disks are not counted.',
            ),
            (
                'igni.cloud.vm.disk.limit',
                'By',
                'The size of the reported VMs\' own disks, by organisation, kind and disk.',
            ),
            ('igni.cloud.node.disk.usage', 'By', 'Space used on each node\'s filesystems, by disk (data, volumes).'),
            ('igni.cloud.node.disk.limit', 'By', 'The size of each node\'s filesystems, by disk.'),
            ('igni.cloud.node.cpu.usage', '{cpu}', 'CPUs busy on each node, its VMs and its own work.'),
            ('igni.cloud.node.cpu.limit', '{cpu}', 'CPUs each node has.'),
            ('igni.cloud.queue.waiting', '{wake}', 'Wakes waiting for room, by organisation and reason.'),
            (
                'igni.cloud.queue.oldest',
                's',
                'How long the oldest wake waiting for room has waited, by organisation and reason.',
            ),
            ('igni.org.info', '{organization}', 'Always 1 per organisation; its id and name are the payload.'),
            (
                'igni.connection.info',
                '{connection}',
                'Always 1 per named model connection called in the last day; its id and name are the payload.',
            ),
        ):
            meter.create_observable_gauge(
                name, callbacks=[self.gauges.callback(name)], unit=unit, description=description
            )
        self._bound = True

    def unbind(self) -> None:
        self._bound = False
        self.gauges.clear()

    def http_request(self, *, method: str, route: str, status: int, seconds: float) -> None:
        if self._bound:
            self._http.record(seconds, {A.METHOD: method, A.ROUTE: route, A.STATUS: status})

    def queue_wait(self, *, org: str, seconds: float) -> None:
        if self._bound:
            self._queue_wait.record(seconds, {A.ORG: org})

    def model_call(self, reading: ModelCallReading) -> None:
        if not self._bound:
            return
        attributes = self.model_attributes(reading)
        self._model_requests.add(1, attributes)
        self._model_duration.record(reading.duration_s, attributes)
        self._add(self._model_tokens, reading.input_tokens, attributes | {A.TOKEN_TYPE: 'input'})
        self._add(self._model_tokens, reading.output_tokens, attributes | {A.TOKEN_TYPE: 'output'})
        self._add(self._cache_tokens, reading.cache_read_tokens, attributes | {A.CACHE_OPERATION: 'read'})
        self._add(self._cache_tokens, reading.cache_write_tokens, attributes | {A.CACHE_OPERATION: 'write'})
        self._connection_named(reading.connection_id, reading.connection_name)

    def upstream_answered(self, reading: UpstreamReading) -> None:
        if not self._bound:
            return
        attributes: dict[str, AttributeValue] = {
            A.API: reading.api,
            A.CONNECTION: reading.connection_id,
            A.CONNECTION_KIND: reading.connection_kind,
            A.CONNECTION_SCOPE: reading.connection_scope,
            A.MODEL: reading.model,
        }
        if reading.status is not None:
            attributes[A.STATUS] = reading.status
        if reading.error_type is not None:
            attributes[A.ERROR] = reading.error_type
        self._upstream.record(reading.duration_s, attributes)
        self._connection_named(reading.connection_id, reading.connection_name)

    def budget_checked(self, reading: BudgetReading) -> None:
        if not self._bound or reading.maximum <= 0:
            return
        attributes: dict[str, AttributeValue] = {
            A.ORG: reading.org_id,
            A.MODEL: reading.model,
            A.BUDGET_PERIOD: reading.period,
            A.BUDGET_LIMIT: reading.limit,
        }
        point = GaugePoint(attributes=attributes, value=reading.used / reading.maximum, expires_at=reading.expires_at)
        self.gauges.put('igni.budget.utilization', point)

    def budget_refused(self, *, org_id: str, model: str) -> None:
        if self._bound:
            self._budget_refusals.add(1, {A.ORG: org_id, A.MODEL: model})

    def decision_relayed(self, reading: DecisionRelayReading) -> None:
        if not self._bound:
            return
        attributes: dict[str, AttributeValue] = {
            A.DECISIONS_ROUTE: reading.route,
            A.PRODUCER_KIND: reading.producer_kind,
            A.STATUS: reading.status,
        }
        if reading.org_id:
            attributes[A.ORG] = reading.org_id
        self._decisions.record(reading.duration_s, attributes)

    def cloud_snapshot(self, snapshot: CloudLiveReport, *, fresh_for: timedelta) -> None:
        """The gateway's newest snapshot, observed until ``fresh_for`` passes without another."""
        if not self._bound:
            return
        expires = datetime.now(timezone.utc) + fresh_for
        vms: dict[tuple[str, str, str], int] = {}
        memory: dict[tuple[str, str], int] = {}
        network: dict[tuple[str, str, str], float] = {}
        disk: dict[tuple[str, str, str], float] = {}
        for vm in snapshot.vms:
            vms[(vm.org_id, vm.kind, vm.state)] = vms.get((vm.org_id, vm.kind, vm.state), 0) + 1
            memory[(vm.org_id, vm.kind)] = memory.get((vm.org_id, vm.kind), 0) + (vm.memory_used_mib or 0)
            for totals, direction, rate in (
                (network, 'receive', vm.network_in_bytes_per_s),
                (network, 'transmit', vm.network_out_bytes_per_s),
                (disk, 'read', vm.disk_read_bytes_per_s),
                (disk, 'write', vm.disk_write_bytes_per_s),
            ):
                if rate is not None:
                    key = (vm.org_id, vm.kind, direction)
                    totals[key] = totals.get(key, 0.0) + rate
        self.gauges.replace(
            'igni.cloud.vms',
            [
                GaugePoint(attributes={A.ORG: o, A.PRODUCER_KIND: k, A.VM_STATE: s}, value=n, expires_at=expires)
                for (o, k, s), n in vms.items()
            ],
        )
        self.gauges.replace(
            'igni.cloud.vm.memory.usage',
            [
                GaugePoint(attributes={A.ORG: o, A.PRODUCER_KIND: k}, value=mib * _MIB, expires_at=expires)
                for (o, k), mib in memory.items()
            ],
        )
        for name, totals, attribute in (
            ('igni.cloud.vm.network.io.rate', network, A.NETWORK_DIRECTION),
            ('igni.cloud.vm.disk.io.rate', disk, A.DISK_DIRECTION),
        ):
            self.gauges.replace(
                name,
                [
                    GaugePoint(attributes={A.ORG: o, A.PRODUCER_KIND: k, attribute: d}, value=rate, expires_at=expires)
                    for (o, k, d), rate in totals.items()
                ],
            )
        self._disk_space(snapshot, expires)
        self._queue(snapshot, expires)
        for name, values in (
            ('igni.cloud.node.vms', [(node.node_id, node.vms) for node in snapshot.nodes]),
            ('igni.cloud.node.memory.usage', [(node.node_id, node.memory_used_mib * _MIB) for node in snapshot.nodes]),
            (
                'igni.cloud.node.memory.limit',
                [
                    (n.node_id, n.memory_capacity_mib * _MIB)
                    for n in snapshot.nodes
                    if n.memory_capacity_mib is not None
                ],
            ),
            (
                'igni.cloud.node.cpu.usage',
                [(n.node_id, n.cpu_pct / 100) for n in snapshot.nodes if n.cpu_pct is not None],
            ),
            ('igni.cloud.node.cpu.limit', [(n.node_id, n.cpus) for n in snapshot.nodes if n.cpus is not None]),
        ):
            points = [GaugePoint(attributes={A.NODE: node}, value=value, expires_at=expires) for node, value in values]
            self.gauges.replace(name, points)

    def _queue(self, snapshot: CloudLiveReport, expires: datetime) -> None:
        """Each organisation's wakes waiting for room and how long the oldest has waited, by reason."""
        waiting: dict[tuple[str, str], int] = {}
        oldest: dict[tuple[str, str], float] = {}
        for waiter in snapshot.waiting:
            key = (waiter.org_id, waiter.reason)
            waiting[key] = waiting.get(key, 0) + 1
            waited = max((snapshot.taken_at - waiter.since).total_seconds(), 0.0)
            oldest[key] = max(oldest.get(key, 0.0), waited)
        for name, values in (('igni.cloud.queue.waiting', waiting), ('igni.cloud.queue.oldest', oldest)):
            self.gauges.replace(
                name,
                [
                    GaugePoint(attributes={A.ORG: o, A.QUEUE_REASON: r}, value=v, expires_at=expires)
                    for (o, r), v in values.items()
                ],
            )

    def _disk_space(self, snapshot: CloudLiveReport, expires: datetime) -> None:
        """Each organisation's own disks used and their size by kind and disk, and each node's filesystems."""
        used: dict[tuple[str, str, str], int] = {}
        size: dict[tuple[str, str, str], int] = {}
        for vm in snapshot.vms:
            for disk in vm.disks or []:
                if disk.shared:
                    continue
                key = (vm.org_id, vm.kind, disk.disk)
                for totals, value in ((used, disk.used_bytes), (size, disk.size_bytes)):
                    if value is not None:
                        totals[key] = totals.get(key, 0) + value
        for name, totals in (('igni.cloud.vm.disk.usage', used), ('igni.cloud.vm.disk.limit', size)):
            self.gauges.replace(
                name,
                [
                    GaugePoint(attributes={A.ORG: o, A.PRODUCER_KIND: k, A.DISK: d}, value=v, expires_at=expires)
                    for (o, k, d), v in totals.items()
                ],
            )
        filesystems = [(node.node_id, disk) for node in snapshot.nodes for disk in node.disks or []]
        for name, values in (
            ('igni.cloud.node.disk.usage', [(n, d.disk, d.used_bytes) for n, d in filesystems]),
            ('igni.cloud.node.disk.limit', [(n, d.disk, d.size_bytes) for n, d in filesystems]),
        ):
            self.gauges.replace(
                name,
                [
                    GaugePoint(attributes={A.NODE: node, A.DISK: disk}, value=value, expires_at=expires)
                    for node, disk, value in values
                    if value is not None
                ],
            )

    def organisation_names(self, names: list[OrganisationName], *, fresh_for: timedelta) -> None:
        """Each organisation's name beside its id, observed until ``fresh_for`` passes without a refresh."""
        if not self._bound:
            return
        expires = datetime.now(timezone.utc) + fresh_for
        self.gauges.replace(
            'igni.org.info',
            [
                GaugePoint(attributes={A.ORG: org.org_id, A.ORG_NAME: org.name}, value=1, expires_at=expires)
                for org in names
            ],
        )

    @staticmethod
    def model_attributes(reading: ModelCallReading) -> dict[str, AttributeValue]:
        """Who asked, for which model, over which connection; a person by kind only, never by id."""
        attributes: dict[str, AttributeValue] = {
            A.API: reading.api,
            A.PRODUCER_KIND: reading.producer_kind,
            A.MODEL: reading.model,
            A.CONNECTION: reading.connection_id,
            A.CONNECTION_KIND: reading.connection_kind,
            A.CONNECTION_SCOPE: reading.connection_scope,
            A.STREAM: reading.stream,
        }
        if reading.org_id:
            attributes[A.ORG] = reading.org_id
        if reading.app_id:
            attributes[A.APP] = reading.app_id
        return attributes

    def _connection_named(self, connection_id: str, name: str | None) -> None:
        if name:
            expires = datetime.now(timezone.utc) + _CONNECTION_NAME_FRESH_FOR
            attributes: dict[str, AttributeValue] = {A.CONNECTION: connection_id, A.CONNECTION_NAME: name}
            self.gauges.put_by(
                'igni.connection.info', A.CONNECTION, GaugePoint(attributes=attributes, value=1, expires_at=expires)
            )

    @staticmethod
    def _add(counter: Counter, value: int, attributes: dict[str, AttributeValue]) -> None:
        if value > 0:
            counter.add(value, attributes)
