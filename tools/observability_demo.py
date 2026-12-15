"""Synthetic telemetry for every igni component, to try the dashboards without a deployment.

    python tools/observability_demo.py [--endpoint http://localhost:4318] [--minutes 10]

Sends OTLP over HTTP to a collector (observability/compose.yaml's by
default): every metric in observability/catalog.yaml under its own
component's resource (`service.name`, `service.namespace`), with the
instrument, unit and attributes the catalog lists, plus traces that cross
the components the way a real turn does (the igni app → igni → igni server →
a model connection; igni server → the decision model; the Fleet gateway →
a node agent; igni → an extension) and log lines inside those traces.

The values are made up. The names are not: they come from the catalog, so a
dashboard that draws here queries what the components send. This is also
how the collector's Prometheus names were checked against
`tools/gen_observability.py`'s `prometheus_name`.
"""

from __future__ import annotations

import argparse
import logging
import math
import pathlib
import random
import time
from typing import Any

from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.metrics import CallbackOptions, Observation
from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.trace import SpanKind, Status, StatusCode
import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
CATALOG = ROOT / 'observability' / 'catalog.yaml'

ORGS = ['0b6c1f2e-acme', '7d41aa90-globex', 'c3e8d5b1-initech']
#: What each organisation's admins called it (`igni.org.info`).
ORG_NAMES = {
    '0b6c1f2e-acme': 'Acme Corporation',
    '7d41aa90-globex': 'Globex Engineering',
    'c3e8d5b1-initech': 'Initech Platform Team',
}
MODELS = ['claude-sonnet-4-5', 'gpt-5-mini', 'qwen3-coder-30b', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0']
CONNECTIONS = [
    ('anthropic-prod', 'anthropic', 'organization'),
    ('azure-eu', 'azure', 'shared'),
    ('gpu-node-1', 'node', 'shared'),
]
#: The portal names of the connections an organisation added; `gpu-node-1` is the operator's and has none.
CONNECTION_NAMES = {'anthropic-prod': 'Anthropic (production)', 'azure-eu': 'Azure OpenAI EU West'}
NODES = ['node-a', 'node-b']
VMS = [f'person:sha256-{i:04x}' for i in range(6)] + ['app:reports', 'space:design']
EXTENSIONS = ['acme.tickets', 'acme.crm']

#: Artifacts' own metrics, with the values its code records (igni__artifacts docs/opentelemetry.md).
ARTIFACTS_EXAMPLES: dict[str, list[dict[str, Any]]] = {
    'igni.artifacts.versions.written': [{'outcome': 'written'}, {'outcome': 'refused', 'error.type': 'ChainConflict'}],
    'igni.artifacts.staleness.duration': [{'read': 'tree'}, {'read': 'whole'}],
    'igni.artifacts.graph.duration': [
        {'op': 'query'},
        {'op': 'search'},
        {'op': 'ping'},
        {'op': 'query', 'error.type': 'CypherSyntaxError'},
    ],
    'igni.artifacts.tenant.provision.duration': [{}],
    'igni.artifacts.room.occupants': [{}],
    'igni.artifacts.run.documents': [{'outcome': o} for o in ('resolved', 'resolved', 'verified', 'failed', 'waiting')],
    'igni.artifacts.run.duration': [{'state': 'done'}, {'state': 'stopped'}],
    'igni.artifacts.completion.duration': [{'step': 'model'}, {'step': 'session'}],
    'igni.artifacts.embedder.duration': [
        {'op': o, 'batch': b} for o, b in (('embed', '9-32'), ('embed', '1'), ('rerank', '33+'))
    ],
}

EXAMPLES: dict[str, list[Any]] = {
    'igni.org.id': ORGS,
    'igni.producer.kind': ['person', 'person', 'person', 'app', 'space'],
    'igni.app.id': ['', 'reports', 'design'],
    'igni.api': ['chat', 'messages'],
    'igni.stream': [True, False],
    'gen_ai.request.model': MODELS,
    'gen_ai.token.type': ['input', 'output'],
    'igni.cache.operation': ['read', 'write'],
    'igni.budget.period': ['day', 'month'],
    'igni.budget.limit': ['tokens', 'requests'],
    'igni.decisions.route': ['predict', 'predict', 'decide'],
    'igni.vm.state': ['running', 'paused', 'suspended', 'offloaded'],
    'igni.node.id': NODES,
    'http.request.method': ['GET', 'POST'],
    'http.route': ['/v1/chat/completions', '/v1/portal/groups/{group_id}', '/v1/messages', '/v1/portal/usage'],
    'http.response.status_code': [200, 200, 200, 200, 200, 200, 201, 404, 200, 500],
    'igni.dependency.name': ['postgres', 'redis'],
    'db.client.connection.pool.name': ['igni'],
    'db.client.connection.state': ['used'],
    'igni.email.purpose': ['signin', 'reset'],
    'igni.email.reason': ['cooldown', 'per_address_hourly'],
    'igni.connection.scope': ['organization', 'shared'],
    'igni.connection.id': [c[0] for c in CONNECTIONS],
    'igni.connection.kind': [c[1] for c in CONNECTIONS],
    'service.version': ['0.14.0'],
    'igni.decisions.outcome': ['ok', 'ok', 'ok', 'ok', 'unavailable', 'error'],
    'igni.decisions.checkpoint': ['laya-1.2'],
    'igni.decisions.priority': ['approval', 'extension'],
    'agent.name': ['coder', 'reviewer', 'planner'],
    'igni.outcome': ['ok', 'ok', 'ok', 'ok', 'error'],
    'llm.model_name': MODELS,
    'igni.token.direction': ['input', 'output', 'cache_read', 'cache_write'],
    'tool.name': ['read_file', 'write_file', 'shell', 'web_fetch', 'grep'],
    'igni.permission.decision': ['', '', 'allow', 'allow', 'deny'],
    'gen_ai.tool.name': ['lookup_ticket', 'create_ticket', 'search_accounts'],
    'error.type': [''],
    'igni.host.op': ['get', 'set', 'call'],
    'igni.host.path': ['notifications.notify', 'settings.read', 'storage.put'],
    'http.method': ['GET', 'POST'],
    'http.status_code': [200, 200, 200, 500],
    'http.scheme': ['http'],
    'http.flavor': ['1.1'],
    'server.address': ['api.example.internal'],
    'igni.listener': ['public', 'nodes', 'admin', 'api'],
    'how': ['running', 'resumed', 'resumed', 'restored_from_base', 'cold_boot'],
    'class': ['live', 'event', 'timed', 'background'],
    'why': ['band', 'layer_not_ready', 'licence', 'wake', 'idle'],
    'outcome': ['done', 'done', 'done', 'later', 'failed'],
    'node': NODES,
    'code': ['busy', 'unreachable'],
    'phase': ['auth', 'wake', 'stream', 'igni_handshake'],
    'pre_wake': ['yes', 'no'],
    'state': ['valid'],
    'status': [200, 200, 404],
    'kind': ['event', 'provision', 'layer_build', 'health', 'move'],
    'budget': ['erase', 'prestart'],
    'work': ['erase', 'reset'],
    'reason': ['idle', 'api'],
    'known': ['yes'],
    'igni.vm.profile': ['standard', 'large'],
    'igni.cpu.mode': ['user', 'system', 'idle', 'iowait', 'steal'],
    'igni.event': ['idle_suspends', 'pressure_reclaims', 'resumes_hot', 'resumes_cold', 'pauses', 'placements_refused'],
    'igni.vm.how': ['running', 'resumed', 'resumed', 'restored_from_base', 'cold_boot', 'insufficient_memory'],
    'igni.vm.reason': ['idle', 'idle', 'api', 'shutdown'],
    'igni.layer.outcome': ['ready', 'ready', 'ready', 'failed'],
    'network.io.direction': ['receive', 'transmit'],
    'disk.io.direction': ['read', 'write'],
}

# A typical value for a histogram, by metric name; the spread is log-normal around it.
MEDIANS = {
    'http.server.request.duration': 0.08,
    'igni.chat.queue.wait': 0.4,
    'igni.model.request.duration': 9.0,
    'igni.upstream.request.duration': 1.2,
    'igni.decisions.relay.duration': 0.35,
    'igni.decisions.duration': 0.3,
    'igni.decisions.queue.duration': 0.05,
    'igni.decisions.inference.duration': 0.22,
    'igni.decisions.model.load.duration': 4.0,
    'igni.agent.run.duration': 45.0,
    'igni.extension.tool.duration': 0.6,
    'igni.extension.host.duration': 0.02,
    'http.server.duration': 45.0,
    'http.client.duration': 120.0,
    'http.client.request.duration': 0.12,
    'igni_node_vm_wake_seconds': 1.8,
    'igni_node_vm_suspend_seconds': 1.4,
    'igni_node_snapshot_record_bytes': 600 * 1024 * 1024,
    'igni_node_layer_build_seconds': 140.0,
}
MS_MEDIANS = {
    'igni_gateway_connect_phase_ms': 120.0,
    'igni_gateway_page_ms': 60.0,
    'igni_gateway_igni_handshake_ms': 40.0,
}

# The boundaries each component gives its histograms, by unit; the ones that keep the SDK's defaults keep them here.
BOUNDARIES = {
    's': [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600],
    'ms': [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
    'By': [2**20 * n for n in (1, 4, 16, 64, 256, 1024, 4096, 16384)],
}
SDK_DEFAULT_BUCKETS = {
    'igni.extension.tool.duration',
    'igni.extension.host.duration',
    'igni.agent.run.duration',
    'http.server.duration',
    'http.client.duration',
}

GAUGES: dict[str, Any] = {
    'igni.budget.utilization': lambda: random.uniform(0.35, 0.97),
    'igni.dependency.up': lambda: 1,
    'igni.build.info': lambda: 1,
    'igni.org.info': lambda: 1,
    'igni.connection.info': lambda: 1,
    'igni.retention.last_success': lambda: time.time() - 3600,
    'igni.clock.skew': lambda: random.uniform(-0.05, 0.05),
    'db.client.connection.count': lambda: random.randint(2, 9),
    'db.client.connection.max': lambda: 20,
    'igni.chat.queue.depth': lambda: random.choice([0, 0, 0, 1, 3]),
    'igni.cloud.vms': lambda: random.randint(1, 6),
    'igni.cloud.vm.memory.usage': lambda: random.randint(2, 12) * 1024**3,
    'igni.cloud.node.vms': lambda: random.randint(3, 8),
    'igni.cloud.node.memory.usage': lambda: random.randint(20, 40) * 1024**3,
    'igni.cloud.node.memory.limit': lambda: 64 * 1024**3,
    'igni.cloud.node.cpu.usage': lambda: random.uniform(4, 26),
    'igni.cloud.node.cpu.limit': lambda: 32,
    'igni.decisions.model.loaded': lambda: 1,
    'igni_node_vm_memory_used_bytes': lambda: random.uniform(1.5, 6) * 1024**3,
    'igni_node_vm_memory_limit_bytes': lambda: 8 * 1024**3,
    'igni_node_vm_memory_ceiling_bytes': lambda: 8 * 1024**3,
    'igni_node_vm_memory_size_bytes': lambda: random.uniform(5, 8) * 1024**3,
    'igni_node_vm_balloon_bytes': lambda: random.uniform(0, 3) * 1024**3,
    'igni_node_vm_connections': lambda: random.choice([0, 1, 1, 2]),
    'igni_node_vm_paused': lambda: random.choice([0, 0, 0, 1]),
    'igni_node_vms': lambda: random.randint(1, 5),
    'igni_node_memory_total_bytes': lambda: 128 * 1024**3,
    'igni_node_memory_available_bytes': lambda: random.uniform(10, 50) * 1024**3,
    'igni_node_placement_free_bytes': lambda: random.uniform(-2, 30) * 1024**3,
    'igni_node_cpus': lambda: 32,
    'igni_node_load1': lambda: random.uniform(4, 30),
    'igni_gateway_connections': lambda: random.randint(3, 20),
    'igni_gateway_node_mem_total_mib': lambda: 131072,
    'igni_gateway_node_mem_available_mib': lambda: random.randint(10000, 50000),
    'igni_gateway_node_running_vms': lambda: random.randint(2, 8),
    'igni_gateway_licence_band': lambda: 50,
    'igni_gateway_licence_people': lambda: 41,
    'igni_gateway_licence_band_exceeded': lambda: 0,
    'igni_gateway_autoscale_desired_nodes': lambda: 2,
    'igni_gateway_autoscale_serving_nodes': lambda: 2,
    'igni_gateway_erasures_overdue': lambda: 0,
}


class Component:
    """One igni component's resource, providers and instruments."""

    def __init__(self, name: str, spec: dict[str, Any], endpoint: str, interval_ms: int) -> None:
        self.name = name
        # Artifacts reports as its extension's id; its embedder by its own name, with no namespace.
        service = {'extension': EXTENSIONS[0], 'artifacts': 'igni.artifacts'}.get(name, name)
        attributes = {
            'service.name': service,
            'service.version': '0.14.0',
            'service.instance.id': f'{service}-demo',
            'deployment.environment.name': 'demo',
        }
        if name in ('extension', 'artifacts'):
            attributes['igni.extension.id'] = service
        elif name != 'igni-artifacts-embedder':
            attributes['service.namespace'] = 'igni'
        if name == 'igni-node-agent':
            attributes['igni.node.id'] = NODES[0]
        self.resource = Resource.create(attributes)
        reader = PeriodicExportingMetricReader(
            OTLPMetricExporter(endpoint=f'{endpoint}/v1/metrics'), export_interval_millis=interval_ms
        )
        self.meters = MeterProvider(resource=self.resource, metric_readers=[reader])
        self.tracer_provider = TracerProvider(resource=self.resource)
        self.tracer_provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=f'{endpoint}/v1/traces')))
        self.tracer = self.tracer_provider.get_tracer(f'igni-demo.{name}')
        self.logger_provider = LoggerProvider(resource=self.resource)
        self.logger_provider.add_log_record_processor(
            BatchLogRecordProcessor(OTLPLogExporter(endpoint=f'{endpoint}/v1/logs'))
        )
        self.log = logging.getLogger(f'igni-demo.{name}')
        self.log.setLevel(logging.INFO)
        self.log.propagate = False
        self.log.addHandler(LoggingHandler(logger_provider=self.logger_provider))
        meter = self.meters.get_meter(f'igni-demo.{name}')
        self.instruments: list[tuple[dict[str, Any], Any, list[dict[str, Any]]]] = []
        for metric in spec['metrics']:
            combos = combinations(metric)
            if metric['type'] == 'counter':
                instrument = meter.create_counter(metric['name'], unit=metric.get('unit', ''))
            elif metric['type'] == 'updown':
                instrument = meter.create_up_down_counter(metric['name'], unit=metric.get('unit', ''))
            elif metric['type'] == 'histogram':
                unit = metric.get('unit', '') or ('ms' if metric['name'].endswith('_ms') else '')
                bounds = None if metric['name'] in SDK_DEFAULT_BUCKETS else BOUNDARIES.get(unit)
                instrument = meter.create_histogram(
                    metric['name'], unit=metric.get('unit', ''), explicit_bucket_boundaries_advisory=bounds
                )
            else:
                meter.create_observable_gauge(
                    metric['name'], callbacks=[gauge_callback(metric, combos)], unit=metric.get('unit', '')
                )
                continue
            self.instruments.append((metric, instrument, combos))

    def tick(self) -> None:
        for metric, instrument, combos in self.instruments:
            for attributes in combos:
                if metric['type'] == 'counter':
                    instrument.add(counter_step(metric, attributes), attributes)
                elif metric['type'] == 'updown':
                    instrument.add(random.choice([-1, 1]) if random.random() < 0.3 else 0, attributes)
                else:
                    for _ in range(random.randint(1, 4)):
                        instrument.record(histogram_value(metric, attributes), attributes)

    def shutdown(self) -> None:
        self.meters.shutdown()
        self.tracer_provider.shutdown()
        self.logger_provider.shutdown()


def combinations(metric: dict[str, Any]) -> list[dict[str, Any]]:
    """A few attribute sets per metric; per-VM metrics one per VM, by-state metrics one per state."""
    keys = [k for k in metric.get('attributes', []) if k not in ('igni.extension.id',)]
    name = metric['name']
    if (
        name.startswith('igni_node_vm_')
        and name != 'igni_node_vm_wake_seconds'
        and name != 'igni_node_vm_suspend_seconds'
    ):
        return [
            {
                'igni.node.id': NODES[i % 2],
                'igni.producer.id': vm,
                'igni.org.id': ORGS[i % 3],
                'igni.vm.profile': 'standard',
            }
            for i, vm in enumerate(VMS)
        ]
    if name == 'igni_node_vms':
        return [{'igni.node.id': n, 'igni.vm.state': s} for n in NODES for s in EXAMPLES['igni.vm.state']]
    if name == 'igni_node_cpu_seconds_total':
        return [{'igni.node.id': n, 'igni.cpu.mode': m} for n in NODES for m in EXAMPLES['igni.cpu.mode']]
    if name == 'igni_gateway_node_state':
        return [{'node': 'node-a', 'state': 'active'}, {'node': 'node-b', 'state': 'draining'}]
    if name == 'igni_gateway_licence_state':
        return [{'state': s} for s in ('valid', 'grace', 'read_only', 'unlicensed')]
    if name == 'igni.cloud.vms':
        return [
            {'igni.org.id': org, 'igni.producer.kind': 'person', 'igni.vm.state': state}
            for org in ORGS
            for state in ('working', 'idle', 'paused')
        ]
    if name == 'igni.llm.tokens':
        # Claude reports cache writes and an input without the cache; an OpenAI model's input holds its cache
        # reads and it reports no writes; the local model has no cache.
        directions = {
            'claude': ['input', 'output', 'cache_read', 'cache_write'],
            'gpt': ['input', 'output', 'cache_read'],
            'qwen': ['input', 'output'],
        }
        return [
            {'llm.model_name': model, 'igni.token.direction': direction}
            for model in MODELS
            for family, listed in directions.items()
            if family in model
            for direction in listed
        ]
    if name.startswith('igni.cloud.node.'):
        return [{'igni.node.id': node} for node in NODES]
    if name in ('igni.cloud.vm.network.io.rate', 'igni.cloud.vm.disk.io.rate'):
        key = 'network.io.direction' if 'network' in name else 'disk.io.direction'
        return [
            {'igni.org.id': org, 'igni.producer.kind': kind, key: direction}
            for org in ORGS
            for kind in ('person', 'app', 'space')
            for direction in EXAMPLES[key]
        ]
    if name == 'igni.org.info':
        return [{'igni.org.id': org, 'igni.org.name': ORG_NAMES[org]} for org in ORGS]
    if name == 'igni.connection.info':
        return [{'igni.connection.id': c, 'igni.connection.name': n} for c, n in CONNECTION_NAMES.items()]
    if name == 'igni.dependency.up':
        return [{'igni.dependency.name': 'postgres'}, {'igni.dependency.name': 'redis'}]
    if name in ARTIFACTS_EXAMPLES:
        return ARTIFACTS_EXAMPLES[name]
    if not keys:
        return [{}]
    combos = []
    for _ in range(6 if len(keys) > 2 else 3):
        combo = {}
        for key in keys:
            value = random.choice(EXAMPLES.get(key, [f'{key}-x']))
            if value != '':
                combo[key] = value
        if 'igni.connection.id' in keys:
            connection = random.choice(CONNECTIONS)
            combo |= {'igni.connection.id': connection[0], 'igni.connection.kind': connection[1]}
            combo['igni.connection.scope'] = connection[2]
        combos.append(combo)
    if 'http.response.status_code' in keys and name == 'igni.upstream.request.duration':
        combos += [
            {
                'igni.connection.id': 'azure-eu',
                'igni.connection.kind': 'azure',
                'igni.connection.scope': 'shared',
                'gen_ai.request.model': 'gpt-5-mini',
                'igni.api': 'chat',
                'http.response.status_code': 429,
                'error.type': '429',
            },
            {
                'igni.connection.id': 'gpu-node-1',
                'igni.connection.kind': 'node',
                'igni.connection.scope': 'shared',
                'gen_ai.request.model': 'qwen3-coder-30b',
                'igni.api': 'chat',
                'error.type': 'ConnectTimeout',
            },
        ]
    if name == 'igni.extension.tool.duration':
        combos.append({'gen_ai.tool.name': 'create_ticket', 'error.type': 'ValueError'})
    if name in ('igni.tool.calls',):
        combos.append({'tool.name': 'shell', 'igni.outcome': 'denied', 'igni.permission.decision': 'deny'})
    if name == 'igni.model.requests' or name == 'igni.model.tokens' or name == 'igni.model.cache.tokens':
        for combo in combos:
            connection = random.choice(CONNECTIONS)
            combo |= {
                'igni.connection.id': connection[0],
                'igni.connection.kind': connection[1],
                'igni.connection.scope': connection[2],
            }
    if name == 'igni.decisions.questions' or name.startswith('igni.decisions.') and name.endswith('duration'):
        for combo in combos:
            combo['http.response.status_code'] = {'ok': 200, 'unavailable': 503, 'error': 500}.get(
                combo.get('igni.decisions.outcome', 'ok'), 200
            )
    return combos


def counter_step(metric: dict[str, Any], attributes: dict[str, Any]) -> float:
    unit = metric.get('unit', '')
    name = metric['name']
    if unit == '{token}':
        base = 1800 if attributes.get('gen_ai.token.type', attributes.get('igni.token.direction')) != 'output' else 350
        if name == 'igni.model.cache.tokens':
            base = 1100 if attributes.get('igni.cache.operation') == 'read' else 150
        if name == 'igni.llm.tokens':
            claude = 'claude' in attributes['llm.model_name']
            base = {
                'input': 400 if claude else 1800,
                'output': 350,
                'cache_read': 3000 if claude else 900,
                'cache_write': 300,
            }[attributes['igni.token.direction']]
        return random.randint(base // 2, base * 2)
    if unit == 's':
        return random.uniform(0.5, 3.0) if 'idle' not in str(attributes) else random.uniform(10, 25)
    if unit == 'By':
        return random.randint(1, 50) * 1024 * 1024
    if (
        'failure' in name
        or 'refus' in name
        or 'error' in name
        or 'given_up' in name
        or 'dead' in name
        or 'death' in name
    ):
        return 1 if random.random() < 0.03 else 0
    return random.randint(1, 6)


def histogram_value(metric: dict[str, Any], attributes: dict[str, Any]) -> float:
    name = metric['name']
    if name.startswith('igni_gateway_') and name.endswith('_ms'):
        median = MS_MEDIANS.get(name, 900.0 if attributes.get('how') != 'cold_boot' else 6000.0)
    else:
        median = MEDIANS.get(name, 0.5)
    if attributes.get('igni.vm.how') == 'cold_boot' or attributes.get('how') == 'cold_boot':
        median *= 4
    return max(0.0001, random.lognormvariate(math.log(median), 0.6))


#: Bytes a second per organisation and kind of workspace, by direction; people above apps and spaces.
TRAFFIC = {
    'igni.cloud.vm.network.io.rate': {'receive': 900_000, 'transmit': 250_000},
    'igni.cloud.vm.disk.io.rate': {'read': 3_000_000, 'write': 1_800_000},
}
_ORG_WEIGHT = {ORGS[0]: 1.0, ORGS[1]: 0.55, ORGS[2]: 0.25}
_KIND_WEIGHT = {'person': 1.0, 'app': 0.4, 'space': 0.2}


def traffic(name: str, attributes: dict[str, Any]) -> float:
    direction = attributes.get('network.io.direction') or attributes.get('disk.io.direction')
    base = TRAFFIC[name][direction] * _ORG_WEIGHT[attributes['igni.org.id']]
    return base * _KIND_WEIGHT[attributes['igni.producer.kind']] * random.uniform(0.4, 1.6)


def gauge_callback(metric: dict[str, Any], combos: list[dict[str, Any]]):
    name = metric['name']
    make = GAUGES.get(name, lambda: random.randint(0, 5))

    def callback(_options: CallbackOptions):
        observations = []
        for attributes in combos:
            value = make()
            if name == 'igni_gateway_licence_state':
                value = 1 if attributes['state'] == 'valid' else 0
            if name == 'igni_gateway_node_state':
                value = 1
            if name in TRAFFIC:
                value = traffic(name, attributes)
            observations.append(Observation(value, attributes))
        return observations

    return callback


def turn(components: dict[str, Component]) -> None:
    """One person's turn, traced across the app, igni, igni server, a connection and Laya."""
    app, igni, server = components['igni-app'], components['igni'], components['igni-server']
    org, model = random.choice(ORGS), random.choice(MODELS)
    connection = random.choice(CONNECTIONS)
    failed = random.random() < 0.08
    with app.tracer.start_as_current_span('run', kind=SpanKind.CLIENT) as run:
        run.set_attribute('igni.time_to_first_event_ms', int(random.lognormvariate(math.log(1400), 0.5)))
        run.set_attribute('igni.frames', random.randint(10, 80))
        with igni.tracer.start_as_current_span('rpc send_message', kind=SpanKind.SERVER) as rpc:
            rpc.set_attributes({'rpc.system': 'igni', 'rpc.method': 'send_message'})
            with igni.tracer.start_as_current_span(
                'coder.run', attributes={'openinference.span.kind': 'AGENT', 'agent.name': 'coder', 'igni.org.id': org}
            ):
                with igni.tracer.start_as_current_span(
                    'TOOL shell', attributes={'openinference.span.kind': 'TOOL', 'tool.name': 'shell'}
                ) as tool:
                    decision = random.choice(['allow', 'allow', 'deny'])
                    tool.set_attribute('igni.permission.decision', decision)
                    with server.tracer.start_as_current_span('POST /v1/decisions/predict', kind=SpanKind.SERVER):
                        with components['igni-decisions'].tracer.start_as_current_span(
                            'POST /v1/predict', kind=SpanKind.SERVER
                        ) as laya:
                            laya.set_attributes(
                                {
                                    'igni.decisions.route': 'predict',
                                    'igni.decisions.outcome': 'ok',
                                    'igni.decisions.queue_time_s': 0.01,
                                }
                            )
                            time.sleep(random.uniform(0.01, 0.05))
                    if decision == 'deny':
                        igni.log.info('tool shell denied by policy')
                with igni.tracer.start_as_current_span(
                    'LLM', attributes={'openinference.span.kind': 'LLM', 'llm.model_name': model}
                ):
                    with server.tracer.start_as_current_span(
                        'POST /v1/chat/completions', kind=SpanKind.SERVER
                    ) as request:
                        request.set_attributes(
                            {
                                'igni.org.id': org,
                                'gen_ai.request.model': model,
                                'igni.connection.id': connection[0],
                                'http.route': '/v1/chat/completions',
                            }
                        )
                        with server.tracer.start_as_current_span(
                            f'igni.upstream {connection[1]}', kind=SpanKind.CLIENT
                        ) as upstream:
                            upstream.set_attributes(
                                {'igni.connection.id': connection[0], 'gen_ai.request.model': model}
                            )
                            time.sleep(
                                random.uniform(0.6, 1.4) if random.random() < 0.15 else random.uniform(0.02, 0.1)
                            )
                            if failed:
                                upstream.set_attribute('error.type', '429')
                                upstream.set_status(Status(StatusCode.ERROR))
                                request.set_status(Status(StatusCode.ERROR))
                                server.log.error('upstream %s answered 429 for model %s', connection[0], model)
                            else:
                                server.log.info('model request served by %s', connection[0])
        if failed:
            run.set_attribute('error.type', 'error')
            run.set_status(Status(StatusCode.ERROR))
    for method in random.sample(['list_sessions', 'open_session', 'get_settings', 'set_model'], 2):
        with app.tracer.start_as_current_span(f'rpc {method}', kind=SpanKind.CLIENT) as span:
            span.set_attributes({'rpc.system': 'igni', 'rpc.method': method})
            with igni.tracer.start_as_current_span(f'rpc {method}', kind=SpanKind.SERVER):
                time.sleep(random.uniform(0.002, 0.02))
    if random.random() < 0.3:
        with app.tracer.start_as_current_span('command', kind=SpanKind.CLIENT) as span:
            span.set_attribute('igni.command', random.choice(['/model', '/clear', '/compact']))
    if random.random() < 0.2:
        with app.tracer.start_as_current_span('approval', kind=SpanKind.CLIENT) as span:
            span.set_attribute('igni.approval.decisions', 1)
    if random.random() < 0.1:
        with app.tracer.start_as_current_span('page load') as span:
            span.set_attributes(
                {
                    'igni.page.load_ms': int(random.lognormvariate(math.log(900), 0.4)),
                    'igni.page.navigation': random.choice(['navigate', 'reload']),
                }
            )
    if random.random() < 0.04:
        with app.tracer.start_as_current_span('uncaught error') as span:
            span.set_attributes(
                {'exception.type': 'TypeError', 'igni.error.source': 'promise', 'error.type': 'TypeError'}
            )
            span.set_status(Status(StatusCode.ERROR))
    if random.random() < 0.05:
        with app.tracer.start_as_current_span('desktop backend start') as span:
            span.set_attribute('igni.desktop.trigger', random.choice(['launch', 'restart', 'crash']))
    wake(components)
    extension_call(components)


def wake(components: dict[str, Component]) -> None:
    gateway, node = components['igni-gateway'], components['igni-node-agent']
    with gateway.tracer.start_as_current_span('gateway.wake', kind=SpanKind.SERVER) as span:
        how = random.choice(['running', 'resumed', 'cold_boot'])
        span.set_attributes({'igni.wake.how': how, 'igni.node.id': random.choice(NODES), 'igni.wake.class': 'live'})
        with gateway.tracer.start_as_current_span('gateway.placement'):
            pass
        with gateway.tracer.start_as_current_span('POST /v1/vms/{id}/ensure-running', kind=SpanKind.CLIENT):
            with node.tracer.start_as_current_span('vm.ensure_running', kind=SpanKind.SERVER) as vm:
                vm.set_attribute('igni.vm.how', how)
                time.sleep(random.uniform(0.01, 0.06))


def extension_call(components: dict[str, Component]) -> None:
    igni, extension = components['igni'], components['extension']
    with igni.tracer.start_as_current_span('mcp acme.tickets', kind=SpanKind.CLIENT):
        with extension.tracer.start_as_current_span('tools/call lookup_ticket', kind=SpanKind.SERVER) as span:
            span.set_attributes({'gen_ai.tool.name': 'lookup_ticket', 'gen_ai.operation.name': 'execute_tool'})
            extension.log.info('looked up a ticket')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--endpoint', default='http://localhost:4318')
    parser.add_argument('--minutes', type=float, default=10)
    parser.add_argument('--interval', type=int, default=10, help='seconds between metric exports')
    args = parser.parse_args()
    catalog = yaml.safe_load(CATALOG.read_text())['components']
    components = {
        name: Component(name, spec, args.endpoint, args.interval * 1000)
        for name, spec in catalog.items()
        if name != 'from-traces'
    }
    components['igni-app'] = Component('igni-app', {'metrics': []}, args.endpoint, args.interval * 1000)
    components['igni-app'].resource = components['igni-app'].resource.merge(Resource({'igni.app.host': 'desktop'}))
    app = components['igni-app']
    app.tracer_provider = TracerProvider(resource=app.resource)
    app.tracer_provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=f'{args.endpoint}/v1/traces')))
    app.tracer = app.tracer_provider.get_tracer('igni-app')
    trace.set_tracer_provider(components['igni-server'].tracer_provider)
    deadline = time.monotonic() + args.minutes * 60
    while time.monotonic() < deadline:
        for component in components.values():
            component.tick()
        for _ in range(random.randint(3, 8)):
            turn(components)
        time.sleep(2)
    for component in components.values():
        component.shutdown()


if __name__ == '__main__':
    main()
