"""igni server's metrics and logs go to the operator's collector, scrubbed, and only there.

`app/observability/otel.py` exports traces, metrics and logs when
`OTEL_EXPORTER_OTLP_ENDPOINT` names a collector. These tests hold:

- with no endpoint nothing is built: no provider, no handler, no instrument;
- each signal can be switched off on its own (`OTEL_*_EXPORTER=none`);
- every `/metrics` series arrives over OTLP under its OpenTelemetry name,
  with the same value, and the metrics `/metrics` cannot carry (per
  organisation, model and connection) arrive with their attributes — a
  person by kind, never by id;
- a log record carries the trace and span it was written in, and none of
  the credentials, query strings or `extra=` fields its call passed;
- a `traceparent` the client sent reaches the decisions service through the
  relay, so igni → igni server → Laya is one trace;
- an in-process OTLP receiver gets all three signals over OTLP/HTTP.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import threading
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient
from opentelemetry import trace as otel_trace
from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import ExportLogsServiceRequest
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import ExportMetricsServiceRequest
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
from opentelemetry.sdk._logs.export import InMemoryLogRecordExporter
from opentelemetry.sdk.metrics.export import InMemoryMetricReader, MetricsData
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
import pytest

from app.api.base_v1.schema.cloud_live import CloudLiveReport, LiveNode, LiveNodeDisk, LiveVm, LiveVmDisk
from app.config import OtelConfig, settings
from app.db.sql.schemas.organisation_name import OrganisationName
from app.middlewares.metrics import MetricsMiddleware
from app.monitoring import AUDIT_EVENTS_WRITTEN, BUILD_INFO, CHAT_LEASES, REGISTRY, SERVER_ERRORS
from app.observability.bridged_metrics import BRIDGED_METRICS, RECORDED_INSTEAD
from app.observability.meters import IgniMeters
from app.observability.organisation_names import OrganisationNames
from app.observability.otel import ServerTelemetry
from app.observability.otlp_log_handler import OtlpLogHandler
from app.observability.schemas import BudgetReading, DecisionRelayReading
from app.observability.text_redactor import TextRedactor
from app.observability.upstream_call import UpstreamCall
from app.services.ai.backend import BackendLease
from app.services.ai.chat.schemas import ChatCaller
from app.services.ai.usage_telemetry import UsageTelemetry
from app.services.decisions.relay import DecisionsRelay

TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
TRACEPARENT = f'00-{TRACE_ID}-00f067aa0ba902b7-01'
TOKEN = 'sk-live-planted0123456789abcdef'
BEARER = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwbGFudGVkIn0.c2lnbmF0dXJl'
QUERY_SECRET = 'oauth-code-in-a-query-55d0'
PASSWORD = 'hunter2-planted'
PERSON_ID = 'person-uuid-7d1e'

_OTEL_VARIABLES = (
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_EXPORTER_OTLP_PROTOCOL',
    'OTEL_EXPORTER_OTLP_HEADERS',
    'OTEL_SERVICE_NAME',
    'OTEL_RESOURCE_ATTRIBUTES',
    'OTEL_TRACES_EXPORTER',
    'OTEL_METRICS_EXPORTER',
    'OTEL_LOGS_EXPORTER',
)


@pytest.fixture(autouse=True)
def _clean(monkeypatch: pytest.MonkeyPatch):
    for name in _OTEL_VARIABLES:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def telemetry() -> Iterator[ServerTelemetry]:
    telemetry = ServerTelemetry()
    yield telemetry
    telemetry.stop()


class Sinks:
    """In-memory stand-ins for the three OTLP exporters."""

    def __init__(self) -> None:
        self.spans = InMemorySpanExporter()
        self.metrics = InMemoryMetricReader()
        self.logs = InMemoryLogRecordExporter()

    def start(self, telemetry: ServerTelemetry, app: FastAPI | None = None, **config: str) -> None:
        started = telemetry.start(
            app or FastAPI(),
            OtelConfig(exporter_otlp_endpoint='http://otel-collector:4318', **config),
            span_exporter=self.spans,
            metric_reader=self.metrics,
            log_exporter=self.logs,
        )
        assert started.ok

    def points(self) -> dict[str, list[tuple[dict[str, object], float]]]:
        """Each metric's points as (attributes, value): a sum's or gauge's value, a histogram's count."""
        data: MetricsData | None = self.metrics.get_metrics_data()
        found: dict[str, list[tuple[dict[str, object], float]]] = {}
        for resource_metrics in data.resource_metrics if data else []:
            for scope in resource_metrics.scope_metrics:
                for metric in scope.metrics:
                    for point in metric.data.data_points:
                        value = getattr(point, 'value', None)
                        found.setdefault(metric.name, []).append(
                            (dict(point.attributes or {}), point.count if value is None else value)
                        )
        return found


def lease(**update: object) -> BackendLease:
    return BackendLease(lease_id='l-1', backend_id='acme-vllm', base_url='http://vllm:8000/v1', model='qwen', **update)


class TestNothingIsBuiltWithoutACollector:
    def test_with_no_endpoint_no_provider_handler_or_instrument_exists(self, telemetry):
        handlers = list(logging.getLogger().handlers)

        started = telemetry.start(FastAPI(), OtelConfig())

        assert started.ok is False
        assert not (telemetry.tracing or telemetry.metering or telemetry.shipping_logs)
        assert not IgniMeters().bound
        assert logging.getLogger().handlers == handlers

    def test_recording_while_off_does_nothing_and_raises_nothing(self):
        meters = IgniMeters()
        assert not meters.bound
        meters.http_request(method='GET', route='/x', status=200, seconds=0.1)
        UsageTelemetry.record(
            'chat',
            caller=ChatCaller(user_id=PERSON_ID, org_id='org-1'),
            lease=lease(),
            model='qwen',
            stream=False,
            duration_s=1.0,
            input_tokens=10,
            output_tokens=2,
        )
        with UpstreamCall('chat', lease(), model='qwen') as call:
            call.answered(200)
        assert meters.gauges.fresh('igni.budget.utilization') == []

    def test_each_signal_can_be_switched_off_on_its_own(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry, traces_exporter='none', logs_exporter='none')

        assert telemetry.metering
        assert not telemetry.tracing and not telemetry.shipping_logs
        assert not any(isinstance(h, OtlpLogHandler) for h in logging.getLogger().handlers)

    def test_stopping_takes_the_log_handler_and_the_instruments_away(self, telemetry):
        Sinks().start(telemetry)
        assert any(isinstance(h, OtlpLogHandler) for h in logging.getLogger().handlers)
        assert IgniMeters().bound

        telemetry.stop()

        assert not any(isinstance(h, OtlpLogHandler) for h in logging.getLogger().handlers)
        assert not IgniMeters().bound


class TestTheResourceSaysWhichService:
    def test_service_version_and_environment(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        with telemetry.tracer('test').start_as_current_span('one'):
            pass
        telemetry.flush()

        (span,) = sinks.spans.get_finished_spans()
        attributes = dict(span.resource.attributes)
        assert attributes['service.name'] == 'igni-server'
        assert attributes['service.version'] == settings.app_version
        assert attributes['deployment.environment.name'] == settings.app_env
        assert attributes['deployment.environment'] == settings.app_env
        assert attributes['service.instance.id']

    def test_the_operator_names_the_environment(self, telemetry, monkeypatch):
        monkeypatch.setenv('OTEL_RESOURCE_ATTRIBUTES', 'deployment.environment.name=staging,k8s.cluster.name=eu-1')
        sinks = Sinks()
        sinks.start(telemetry)
        with telemetry.tracer('test').start_as_current_span('one'):
            pass
        telemetry.flush()

        attributes = dict(sinks.spans.get_finished_spans()[0].resource.attributes)
        assert attributes['deployment.environment.name'] == 'staging'
        assert attributes['deployment.environment'] == 'staging'
        assert attributes['k8s.cluster.name'] == 'eu-1'


class TestTheMetricsEndpointsSeriesArriveOverOtlp:
    def test_every_prometheus_series_has_an_otlp_name(self):
        """A series added to `/metrics` and forgotten here would be missing from the customer's Grafana."""
        declared = {m.prometheus.removesuffix('_total') for m in BRIDGED_METRICS}
        declared |= {name.removesuffix('_total') for name in RECORDED_INSTEAD}
        families = {family.name for family in REGISTRY.collect()}

        assert families - declared == set()

    def test_the_same_values_under_the_otlp_names(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        AUDIT_EVENTS_WRITTEN.inc()
        SERVER_ERRORS.labels(route='/v1/portal/groups/{group_id}').inc()
        CHAT_LEASES.labels(scope='organization').inc()
        BUILD_INFO.labels(version=settings.app_version).set(1)

        points = sinks.points()

        written = REGISTRY.get_sample_value('igni_audit_events_written_total')
        assert points['igni.audit.events_written'] == [({}, written)]
        errors = dict((p[0]['http.route'], p[1]) for p in points['igni.http.server.errors'])
        assert errors['/v1/portal/groups/{group_id}'] == REGISTRY.get_sample_value(
            'igni_server_errors_total', {'route': '/v1/portal/groups/{group_id}'}
        )
        scopes = {p[0]['igni.connection.scope'] for p in points['igni.chat.leases']}
        assert 'organization' in scopes
        assert ({'service.version': settings.app_version}, 1.0) in points['igni.build.info']

    def test_a_request_is_counted_by_method_route_template_and_status_code(self, telemetry):
        app = FastAPI()
        app.add_middleware(MetricsMiddleware)

        @app.get('/v1/things/{thing_id}')
        async def thing(thing_id: str) -> dict[str, str]:
            return {'id': thing_id}

        sinks = Sinks()
        sinks.start(telemetry, app)
        TestClient(app).get(f'/v1/things/a-real-id?code={QUERY_SECRET}')

        (point,) = sinks.points()['http.server.request.duration']
        assert point[0] == {
            'http.request.method': 'GET',
            'http.route': '/v1/things/{thing_id}',
            'http.response.status_code': 200,
        }
        assert point[1] == 1


class TestWhatOnlyOtlpCarries:
    def test_a_model_request_counts_by_organisation_model_and_connection_never_the_person(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        caller = ChatCaller(user_id=PERSON_ID, org_id='org-1')

        with telemetry.tracer('test').start_as_current_span('POST /v1/messages'):
            UsageTelemetry.record(
                'messages',
                caller=caller,
                lease=lease(owner_org_id='org-1'),
                model='claude-sonnet',
                stream=True,
                duration_s=2.5,
                input_tokens=1000,
                output_tokens=50,
                cache_read_tokens=800,
                cache_write_tokens=100,
            )
        telemetry.flush()
        points = sinks.points()

        expected = {
            'igni.api': 'messages',
            'igni.org.id': 'org-1',
            'igni.producer.kind': 'person',
            'gen_ai.request.model': 'claude-sonnet',
            'igni.connection.id': 'acme-vllm',
            'igni.connection.kind': 'openai',
            'igni.connection.scope': 'organization',
            'igni.stream': True,
        }
        assert points['igni.model.requests'] == [(expected, 1)]
        tokens = {p[0]['gen_ai.token.type']: p[1] for p in points['igni.model.tokens']}
        assert tokens == {'input': 1000, 'output': 50}
        cached = {p[0]['igni.cache.operation']: p[1] for p in points['igni.model.cache.tokens']}
        assert cached == {'read': 800, 'write': 100}
        assert points['igni.model.request.duration'][0][1] == 1
        assert PERSON_ID not in json.dumps(points, default=str), 'a person is a kind on a metric, never an id'

        (span,) = sinks.spans.get_finished_spans()
        assert span.attributes['igni.producer.id'] == PERSON_ID
        assert span.attributes['igni.org.id'] == 'org-1'
        assert span.attributes['gen_ai.usage.input_tokens'] == 1000

    def test_a_named_connection_is_named_beside_its_id_and_the_name_is_on_nothing_else(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        named = lease(owner_org_id='org-1', name='Acme vLLM (Frankfurt)')

        UsageTelemetry.record(
            'chat',
            caller=ChatCaller(user_id=PERSON_ID, org_id='org-1'),
            lease=named,
            model='qwen',
            stream=False,
            duration_s=1.0,
            input_tokens=10,
            output_tokens=5,
        )
        UsageTelemetry.record(
            'chat',
            caller=ChatCaller(user_id=PERSON_ID, org_id='org-1'),
            lease=lease().model_copy(update={'backend_id': 'static-node'}),
            model='qwen',
            stream=False,
            duration_s=1.0,
            input_tokens=10,
            output_tokens=5,
        )
        points = sinks.points()

        assert points['igni.connection.info'] == [
            ({'igni.connection.id': 'acme-vllm', 'igni.connection.name': 'Acme vLLM (Frankfurt)'}, 1)
        ], 'a connection with no portal name is left to the id the dashboards fall back to'
        others = {name: p for name, p in points.items() if name != 'igni.connection.info'}
        assert 'Acme vLLM (Frankfurt)' not in json.dumps(others, default=str)

        UsageTelemetry.record(
            'chat',
            caller=ChatCaller(user_id=PERSON_ID, org_id='org-1'),
            lease=named.model_copy(update={'name': 'Acme vLLM (Berlin)'}),
            model='qwen',
            stream=False,
            duration_s=1.0,
            input_tokens=1,
            output_tokens=1,
        )
        assert sinks.points()['igni.connection.info'] == [
            ({'igni.connection.id': 'acme-vllm', 'igni.connection.name': 'Acme vLLM (Berlin)'}, 1)
        ], 'a renamed connection is one series under its new name, not two'

    def test_an_app_is_counted_by_its_own_id(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        caller = ChatCaller(user_id='app:app-9', org_id='org-1', app_id='app-9', is_machine=True)

        UsageTelemetry.record(
            'chat',
            caller=caller,
            lease=lease(),
            model='qwen',
            stream=False,
            duration_s=1,
            input_tokens=5,
            output_tokens=1,
        )

        (point,) = sinks.points()['igni.model.requests']
        assert point[0]['igni.producer.kind'] == 'app'
        assert point[0]['igni.app.id'] == 'app-9'
        assert point[0]['igni.connection.scope'] == 'shared'

    def test_an_upstream_429_and_a_transport_failure_are_told_apart(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)

        tracer = telemetry.tracer('test')
        with UpstreamCall('chat', lease(), model='qwen', tracer=tracer) as call:
            call.answered(429)
        with pytest.raises(ConnectionError):
            with UpstreamCall('chat', lease(), model='qwen', tracer=tracer):
                raise ConnectionError('refused')
        with UpstreamCall('chat', lease(), model='qwen', tracer=tracer) as call:
            call.answered(200)
        telemetry.flush()

        outcomes = sorted(
            (p[0].get('http.response.status_code', 0), p[0].get('error.type', ''))
            for p in sinks.points()['igni.upstream.request.duration']
        )
        assert outcomes == [(0, 'ConnectionError'), (200, ''), (429, '429')]
        spans = {s.attributes.get('error.type', ''): s for s in sinks.spans.get_finished_spans()}
        assert spans['429'].name == 'igni.upstream openai'
        assert spans['429'].attributes['igni.connection.id'] == 'acme-vllm'
        assert spans['ConnectionError'].status.status_code is otel_trace.StatusCode.ERROR
        assert spans['ConnectionError'].status.description is None, 'the failure text stays out'

    def test_a_budgets_use_is_a_share_of_its_limit_until_its_window_resets(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        later = datetime.now(timezone.utc) + timedelta(hours=1)
        meters = IgniMeters()
        meters.budget_checked(
            BudgetReading(
                org_id='org-1', model='qwen', period='day', limit='tokens', used=500, maximum=1000, expires_at=later
            )
        )
        meters.budget_checked(
            BudgetReading(
                org_id='org-2',
                model='qwen',
                period='day',
                limit='tokens',
                used=9,
                maximum=10,
                expires_at=datetime.now(timezone.utc) - timedelta(seconds=1),
            )
        )
        meters.budget_refused(org_id='org-1', model='qwen')

        points = sinks.points()
        assert points['igni.budget.utilization'] == [
            (
                {
                    'igni.org.id': 'org-1',
                    'gen_ai.request.model': 'qwen',
                    'igni.budget.period': 'day',
                    'igni.budget.limit': 'tokens',
                },
                0.5,
            )
        ]
        assert points['igni.budget.refusals'] == [({'igni.org.id': 'org-1', 'gen_ai.request.model': 'qwen'}, 1)]

    def test_the_clouds_vms_and_nodes_from_the_newest_snapshot(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        snapshot = CloudLiveReport(
            taken_at=datetime.now(timezone.utc),
            interval_s=5,
            vms=[
                LiveVm(org_id='org-1', kind='person', producer_id=PERSON_ID, state='running', memory_used_mib=512),
                LiveVm(org_id='org-1', kind='person', producer_id='p-2', state='running', memory_used_mib=256),
                LiveVm(org_id='org-1', kind='app', producer_id='app-9', state='paused'),
            ],
            nodes=[LiveNode(node_id='node-a', vms=3, memory_used_mib=1024, memory_capacity_mib=8192)],
        )

        IgniMeters().cloud_snapshot(snapshot, fresh_for=timedelta(seconds=15))
        points = sinks.points()

        vms = {(p[0]['igni.producer.kind'], p[0]['igni.vm.state']): p[1] for p in points['igni.cloud.vms']}
        assert vms == {('person', 'running'): 2, ('app', 'paused'): 1}
        memory = {p[0]['igni.producer.kind']: p[1] for p in points['igni.cloud.vm.memory.usage']}
        assert memory['person'] == 768 * 1024 * 1024
        assert points['igni.cloud.node.memory.limit'] == [({'igni.node.id': 'node-a'}, 8192 * 1024 * 1024)]
        assert PERSON_ID not in json.dumps(points, default=str)

        IgniMeters().cloud_snapshot(snapshot, fresh_for=timedelta(seconds=-1))
        assert 'igni.cloud.vms' not in sinks.points(), 'a stale snapshot is not reported as the cloud now'

    def test_the_clouds_traffic_and_node_cpu_from_the_newest_snapshot(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        traffic = {'network_in_bytes_per_s': 1000.0, 'network_out_bytes_per_s': 50.0, 'disk_read_bytes_per_s': 8.0}
        snapshot = CloudLiveReport(
            taken_at=datetime.now(timezone.utc),
            interval_s=5,
            vms=[
                LiveVm(org_id='org-1', kind='person', producer_id=PERSON_ID, state='running', **traffic),
                LiveVm(org_id='org-1', kind='person', producer_id='p-2', state='running', **traffic),
                # From an older Fleet: no traffic, so no point says it had none.
                LiveVm(org_id='org-1', kind='app', producer_id='app-9', state='running'),
            ],
            nodes=[
                LiveNode(node_id='node-a', vms=3, memory_used_mib=1024, cpu_pct=350.0, cpus=16),
                LiveNode(node_id='node-old', vms=0, memory_used_mib=0),
            ],
        )

        IgniMeters().cloud_snapshot(snapshot, fresh_for=timedelta(seconds=15))
        points = sinks.points()

        network = {
            (p[0]['igni.producer.kind'], p[0]['network.io.direction']): p[1]
            for p in points['igni.cloud.vm.network.io.rate']
        }
        assert network == {('person', 'receive'): 2000.0, ('person', 'transmit'): 100.0}
        disk = {
            (p[0]['igni.producer.kind'], p[0]['disk.io.direction']): p[1] for p in points['igni.cloud.vm.disk.io.rate']
        }
        assert disk == {('person', 'read'): 16.0}
        assert points['igni.cloud.node.cpu.usage'] == [({'igni.node.id': 'node-a'}, 3.5)]
        assert points['igni.cloud.node.cpu.limit'] == [({'igni.node.id': 'node-a'}, 16)]
        assert PERSON_ID not in json.dumps(points, default=str)

    def test_the_clouds_disk_space_by_organisation_kind_and_disk_and_each_nodes(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        gib = 1 << 30

        def disks(used: int) -> list[LiveVmDisk]:
            return [
                LiveVmDisk(disk='volume', size_bytes=10 * gib, used_bytes=used, allocated_bytes=4 * gib),
                LiveVmDisk(disk='memory', size_bytes=2 * gib, used_bytes=gib // 4, allocated_bytes=gib // 4),
                # One copy on the node serves every VM: never counted as theirs.
                LiveVmDisk(disk='image', size_bytes=gib, used_bytes=gib, allocated_bytes=gib, shared=True),
            ]

        snapshot = CloudLiveReport(
            taken_at=datetime.now(timezone.utc),
            interval_s=5,
            vms=[
                LiveVm(org_id='org-1', kind='person', producer_id=PERSON_ID, state='running', disks=disks(3 * gib)),
                LiveVm(org_id='org-1', kind='person', producer_id='p-2', state='paused', disks=disks(gib)),
                # Its guest does not report the volume's use yet: its size still counts, its use does not.
                LiveVm(
                    org_id='org-1',
                    kind='app',
                    producer_id='app-9',
                    state='running',
                    disks=[LiveVmDisk(disk='volume', size_bytes=5 * gib, allocated_bytes=gib)],
                ),
                # From an older Fleet: no disks, so no point.
                LiveVm(org_id='org-2', kind='person', producer_id='p-3', state='running'),
            ],
            nodes=[
                LiveNode(
                    node_id='node-a',
                    vms=3,
                    memory_used_mib=1,
                    disks=[
                        LiveNodeDisk(disk='data', size_bytes=500 * gib, used_bytes=120 * gib, available_bytes=300 * gib)
                    ],
                ),
                LiveNode(node_id='node-old', vms=0, memory_used_mib=0),
            ],
        )

        IgniMeters().cloud_snapshot(snapshot, fresh_for=timedelta(seconds=15))
        points = sinks.points()

        def by_disk(name: str) -> dict[tuple[str, str, str], float]:
            return {(a['igni.org.id'], a['igni.producer.kind'], a['igni.disk']): v for a, v in points[name]}

        assert by_disk('igni.cloud.vm.disk.usage') == {
            ('org-1', 'person', 'volume'): 4 * gib,
            ('org-1', 'person', 'memory'): gib // 2,
        }
        assert by_disk('igni.cloud.vm.disk.limit') == {
            ('org-1', 'person', 'volume'): 20 * gib,
            ('org-1', 'person', 'memory'): 4 * gib,
            ('org-1', 'app', 'volume'): 5 * gib,
        }
        assert points['igni.cloud.node.disk.usage'] == [({'igni.node.id': 'node-a', 'igni.disk': 'data'}, 120 * gib)]
        assert points['igni.cloud.node.disk.limit'] == [({'igni.node.id': 'node-a', 'igni.disk': 'data'}, 500 * gib)]
        assert PERSON_ID not in json.dumps(points, default=str)

    def test_a_relayed_decision_by_route_and_status(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)

        IgniMeters().decision_relayed(
            DecisionRelayReading(
                org_id='org-1', producer_kind='person', route='predict', status=200, attempts=1, duration_s=0.3
            )
        )

        (point,) = sinks.points()['igni.decisions.relay.duration']
        assert point[0] == {
            'igni.decisions.route': 'predict',
            'igni.producer.kind': 'person',
            'http.response.status_code': 200,
            'igni.org.id': 'org-1',
        }


class _Organisations:
    """Stands in for the organisations table; counts how often it was read."""

    def __init__(self, names: list[OrganisationName]) -> None:
        self.rows = names
        self.reads = 0

    async def names(self) -> list[OrganisationName]:
        self.reads += 1
        return self.rows


class TestOrganisationsAreNamedForTheOperatorsDashboards:
    async def test_each_organisation_is_one_series_with_its_id_and_name(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        table = _Organisations(
            [OrganisationName(org_id='org-1', name='Acme Corporation'), OrganisationName(org_id='org-2', name='Globex')]
        )

        assert await OrganisationNames(organisations=table).refresh()
        points = sinks.points()

        assert sorted(points['igni.org.info'], key=str) == [
            ({'igni.org.id': 'org-1', 'igni.org.name': 'Acme Corporation'}, 1),
            ({'igni.org.id': 'org-2', 'igni.org.name': 'Globex'}, 1),
        ]

    async def test_an_export_reads_the_cache_never_the_database(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        table = _Organisations([OrganisationName(org_id='org-1', name='Acme Corporation')])
        await OrganisationNames(organisations=table).refresh()

        for _ in range(3):
            sinks.points()

        assert table.reads == 1

    async def test_a_rename_and_a_deletion_show_at_the_next_refresh(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        table = _Organisations(
            [OrganisationName(org_id='org-1', name='Acme'), OrganisationName(org_id='org-2', name='Gone Ltd')]
        )
        names = OrganisationNames(organisations=table)
        await names.refresh()

        table.rows = [OrganisationName(org_id='org-1', name='Acme Corporation')]
        await names.refresh()

        assert sinks.points()['igni.org.info'] == [({'igni.org.id': 'org-1', 'igni.org.name': 'Acme Corporation'}, 1)]

    async def test_with_metrics_off_the_table_is_not_read(self):
        table = _Organisations([OrganisationName(org_id='org-1', name='Acme Corporation')])

        assert not await OrganisationNames(organisations=table).refresh()
        assert table.reads == 0

    async def test_the_loop_keeps_going_after_a_failed_read(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)

        class Flaky(_Organisations):
            async def names(self) -> list[OrganisationName]:
                self.reads += 1
                if self.reads == 1:
                    raise RuntimeError('database away')
                return self.rows

        table = Flaky([OrganisationName(org_id='org-1', name='Acme Corporation')])
        names = OrganisationNames(organisations=table, interval_seconds=0.01)
        names.start()
        for _ in range(200):
            if table.reads >= 2:
                break
            await asyncio.sleep(0.01)
        await names.stop()

        assert sinks.points()['igni.org.info'] == [({'igni.org.id': 'org-1', 'igni.org.name': 'Acme Corporation'}, 1)]


class TestLogs:
    def test_a_record_carries_its_trace_and_none_of_its_secrets(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)
        log = logging.getLogger('app.services.planted')
        log.setLevel(logging.INFO)

        with telemetry.tracer('test').start_as_current_span('request') as span:
            log.warning(
                'Upstream refused key %s with Authorization: Bearer %s at '
                'https://u:p@api.example.com/v1/x?code=%s password=%s',
                TOKEN,
                BEARER,
                QUERY_SECRET,
                PASSWORD,
                extra={'prompt': 'the customer source in an extra'},
            )
            try:
                raise ValueError(f'bad token={TOKEN}')
            except ValueError:
                log.exception('It failed')
        telemetry.flush()

        records = [r.log_record for r in sinks.logs.get_finished_logs() if r.instrumentation_scope.name == log.name]
        assert len(records) == 2
        warned, failed = records
        context = span.get_span_context()
        assert (warned.trace_id, warned.span_id) == (context.trace_id, context.span_id)
        assert warned.severity_text == 'WARN'
        assert 'https://api.example.com' in str(warned.body)
        everything = json.dumps(
            [str(r.body) for r in records] + [dict(r.attributes or {}) for r in records], default=str
        )
        for leaked in (TOKEN, BEARER, QUERY_SECRET, PASSWORD, 'u:p@', '/v1/x', 'the customer source'):
            assert leaked not in everything, f'{leaked!r} was exported'
        assert 'prompt' not in dict(warned.attributes or {})
        assert failed.attributes['exception.type'] == 'ValueError'
        assert 'It failed' == failed.body

    def test_no_persons_address_or_sign_in_code_is_exported(self, telemetry):
        # Found on the KVM proof of 2026-12-06: both lines reached the operator's Loki with the address in them.
        from app.services.email import delivery

        sinks = Sinks()
        sinks.start(telemetry)
        delivery.logger.setLevel(logging.INFO)
        delivery.logger.info('%s — skipped the %s message to %s', 'EMAIL DISABLED', 'welcome', 'ada@acme-otel.zzz')
        delivery.logger.warning(
            '%s — %s code for %s is %s. No relay', 'EMAIL DISABLED', 'sign-up', 'ada@acme-otel.zzz', '961084'
        )
        telemetry.flush()

        bodies = [
            str(r.log_record.body)
            for r in sinks.logs.get_finished_logs()
            if r.instrumentation_scope.name == delivery.logger.name
        ]
        assert len(bodies) == 2
        for leaked in ('ada@acme-otel.zzz', 'acme-otel.zzz', '961084'):
            assert not [b for b in bodies if leaked in b], f'{leaked!r} was exported'
        assert 'skipped the welcome message to [redacted]' in bodies[0]

    def test_the_sdks_own_records_are_not_exported(self, telemetry):
        sinks = Sinks()
        sinks.start(telemetry)

        logging.getLogger('opentelemetry.exporter').error('export failed')
        logging.getLogger('uvicorn.access').error('127.0.0.1 - "GET /v1/x?code=%s"', QUERY_SECRET)
        telemetry.flush()

        assert not [
            r
            for r in sinks.logs.get_finished_logs()
            if r.instrumentation_scope.name.startswith(('opentelemetry', 'uvicorn'))
        ]


class TestTheRedactor:
    @pytest.mark.parametrize(
        ('text', 'gone'),
        [
            (f'key {TOKEN}', TOKEN),
            ('aws AKIAABCDEFGHIJKLMNOP done', 'AKIAABCDEFGHIJKLMNOP'),
            ('gh ghp_abcdefghijklmnopqrstuvwxyz0123', 'ghp_abcdefghijklmnopqrstuvwxyz0123'),
            (f'Authorization: Bearer {BEARER}', BEARER),
            (f'jwt {BEARER}', BEARER),
            ('{"api_key": "abc123secret"}', 'abc123secret'),
            ('client_secret=s3cr3t&x=1', 's3cr3t'),
            ('postgresql://myuser:pw@db:5432/ember?sslmode=disable', 'myuser:pw'),
            (f'https://idp.example.com/cb?code={QUERY_SECRET}', QUERY_SECRET),
            ('EMAIL DISABLED — skipped the welcome message to ada@acme-otel.zzz', 'ada@acme-otel.zzz'),
            ('invited Grace.Hopper+ops@navy.example.co.uk to Acme', 'Grace.Hopper+ops@navy.example.co.uk'),
            ('EMAIL DISABLED — sign-up code for ada@acme-otel.zzz is 961084. No relay is configured', '961084'),
        ],
    )
    def test_a_credential_or_url_detail_is_taken_out(self, text, gone):
        assert gone not in TextRedactor.redact(text)

    def test_what_an_operator_needs_stays(self):
        line = 'Node acme-vllm answered 503 after 2.5s for model qwen (14 prompt_tokens)'
        assert TextRedactor.redact(line) == line
        assert TextRedactor.redact('called http://vllm-0:8000/v1/chat') == 'called http://vllm-0:8000'

    def test_a_long_message_is_cut(self):
        assert len(TextRedactor.redact('x' * 100_000)) < TextRedactor.MAX_CHARS + 64

    def test_a_credential_across_the_cut_is_still_taken_out(self):
        text = 'x' * (TextRedactor.MAX_CHARS - 10) + ' ' + TOKEN
        assert TOKEN[:9] not in TextRedactor.redact(text)

    @pytest.mark.parametrize('hostile', ['x' * 200_000, 'a.' * 100_000, 'token' * 40_000, 'eyJ' + 'a' * 200_000])
    def test_a_hostile_line_costs_milliseconds(self, hostile):
        """Every log record passes through here: a pattern that backtracks on a long word stalls the process."""
        started = time.perf_counter()
        TextRedactor.redact(hostile)
        assert time.perf_counter() - started < 0.5


class _FakeLaya(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802 — the stdlib's name
        self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.server.seen.append({k.lower(): v for k, v in self.headers.items()})  # type: ignore[attr-defined]
        body = b'{"result": {}}'
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


class TestOneTraceToTheDecisionsService:
    def test_the_clients_traceparent_reaches_laya_through_the_relay(self, telemetry, monkeypatch):
        laya = ThreadingHTTPServer(('127.0.0.1', 0), _FakeLaya)
        laya.seen = []  # type: ignore[attr-defined]
        threading.Thread(target=laya.serve_forever, daemon=True).start()
        monkeypatch.setattr(settings, 'decisions_url', f'http://127.0.0.1:{laya.server_address[1]}')
        monkeypatch.setattr(settings, 'decisions_guard_url', '')
        monkeypatch.setattr(settings, 'decisions_secret', 'planted-decisions-secret')
        app = FastAPI()

        @app.post('/v1/decisions/predict')
        async def predict() -> dict[str, int]:
            answer = await DecisionsRelay().forward('predict', b'{}')
            return {'status': answer.status}

        sinks = Sinks()
        try:
            sinks.start(telemetry, app)
            response = TestClient(app).post('/v1/decisions/predict', headers={'traceparent': TRACEPARENT})
            telemetry.flush()
        finally:
            laya.shutdown()
            laya.server_close()

        assert response.json() == {'status': 200}
        (sent,) = laya.seen  # type: ignore[attr-defined]
        assert sent['traceparent'].split('-')[1] == TRACE_ID
        assert {format(s.context.trace_id, '032x') for s in sinks.spans.get_finished_spans()} == {TRACE_ID}
        exported = json.dumps([dict(s.attributes or {}) for s in sinks.spans.get_finished_spans()])
        assert 'planted-decisions-secret' not in exported


class _Collector(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802 — the stdlib's name
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        self.server.received.setdefault(self.path, []).append(body)  # type: ignore[attr-defined]
        self.send_response(200)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


class TestARealCollectorReceivesAllThree:
    def test_traces_metrics_and_logs_arrive_over_otlp_http(self, telemetry):
        collector = ThreadingHTTPServer(('127.0.0.1', 0), _Collector)
        collector.received = {}  # type: ignore[attr-defined]
        threading.Thread(target=collector.serve_forever, daemon=True).start()
        endpoint = f'http://127.0.0.1:{collector.server_address[1]}'
        try:
            started = telemetry.start(FastAPI(), OtelConfig(exporter_otlp_endpoint=endpoint))
            assert started.ok
            with telemetry.tracer('test').start_as_current_span('a turn'):
                logging.getLogger('app.planted').warning('token=%s', TOKEN)
            AUDIT_EVENTS_WRITTEN.inc()
            telemetry.flush()
        finally:
            telemetry.stop()
            collector.shutdown()
            collector.server_close()
        received = collector.received  # type: ignore[attr-defined]

        spans = ExportTraceServiceRequest.FromString(received['/v1/traces'][0])
        names = [s.name for r in spans.resource_spans for sc in r.scope_spans for s in sc.spans]
        assert 'a turn' in names
        metric_names = set()
        for raw in received['/v1/metrics']:
            metrics = ExportMetricsServiceRequest.FromString(raw)
            metric_names |= {m.name for r in metrics.resource_metrics for sc in r.scope_metrics for m in sc.metrics}
        assert {'igni.audit.events_written', 'igni.audit.write_failures'} <= metric_names
        logs = ExportLogsServiceRequest.FromString(received['/v1/logs'][0])
        bodies = [lr.body.string_value for r in logs.resource_logs for sc in r.scope_logs for lr in sc.log_records]
        assert 'token=[redacted]' in bodies
        assert TOKEN not in json.dumps(bodies)
