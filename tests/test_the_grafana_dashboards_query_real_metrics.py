"""The Grafana dashboards and alert rules in observability/ query only metrics the components send.

The failure this file exists for is the one that makes a dashboard worse than
none: a panel querying a metric nothing emits draws an empty graph, which reads
as "quiet" rather than "broken", and an alert on such a metric is green
forever. So every expression in every dashboard and rule file is parsed, and
each metric and label it names must come from observability/catalog.yaml in
the Prometheus name the collector gives it; igni server's part of the catalog
is held to the code that records the metrics, and the other components' to
their own documentation when a sibling checkout is there.

The name translation itself (`prometheus_name`) was checked end to end against
the collector the compose stack pins (opentelemetry-collector-contrib 0.166.0):
`tools/observability_demo.py` sent every catalog metric and Prometheus held
exactly the derived names, `_ratio` and unit suffixes included. The cases
below pin what it found.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import importlib.util
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import (
    Gauge,
    Histogram,
    InMemoryMetricReader,
    Sum,
)
import pytest
import yaml

from app.api.base_v1.schema.cloud_live import CloudLiveReport, LiveNode, LiveNodeDisk, LiveVm, LiveVmDisk, LiveWaiter
from app.db.sql.schemas.organisation_name import OrganisationName
from app.observability.bridged_metrics import BRIDGED_METRICS
from app.observability.meters import IgniMeters
from app.observability.schemas import BudgetReading, DecisionRelayReading, ModelCallReading, UpstreamReading

_ROOT = pathlib.Path(__file__).resolve().parent.parent
_GENERATOR = _ROOT / 'tools/gen_observability.py'
_SPEC = importlib.util.spec_from_file_location('gen_observability', _GENERATOR)
gen = importlib.util.module_from_spec(_SPEC)
sys.modules['gen_observability'] = gen
_SPEC.loader.exec_module(gen)

_DASHBOARDS = sorted((_ROOT / 'observability/grafana/dashboards').glob('*.json'))
_RULES = sorted((_ROOT / 'observability/prometheus/rules').glob('*.yaml'))
_CORE_PANELS = {'timeseries', 'stat', 'bargauge', 'table', 'logs', 'nodeGraph', 'traces', 'text', 'row'}
_PROMQL_WORDS = {
    'and', 'or', 'unless', 'by', 'without', 'on', 'ignoring', 'group_left', 'group_right', 'bool', 'offset',
    'inf', 'nan', 'time', 'vector', 'scalar',
}  # fmt: skip


def _catalog() -> dict:
    return yaml.safe_load((_ROOT / 'observability/catalog.yaml').read_text())['components']


def _dashboards() -> list[dict]:
    return [json.loads(path.read_text()) for path in _DASHBOARDS]


def _panels(dashboard: dict) -> list[dict]:
    return [p for p in dashboard['panels'] if p['type'] != 'row']


def _promql() -> list[tuple[str, str]]:
    """Every PromQL expression shipped, with where it is."""
    found = []
    for dashboard in _dashboards():
        for panel in _panels(dashboard):
            for target in panel.get('targets', []):
                if target.get('datasource', {}).get('type') == 'prometheus' and target.get('expr'):
                    found.append((f'{dashboard["title"]} / {panel["title"]}', target['expr']))
        for variable in dashboard['templating']['list']:
            if variable['type'] == 'query':
                found.append((f'{dashboard["title"]} / ${variable["name"]}', variable['definition']))
    for path in _RULES:
        for group in yaml.safe_load(path.read_text())['groups']:
            for rule in group['rules']:
                found.append((f'{path.name} / {rule["alert"]}', str(rule['expr'])))
    return found


def _strip(expr: str) -> str:
    """The expression without strings, selectors' contents, ranges and grouping clauses."""
    expr = re.sub(r'^label_values\((.*),\s*\w+\)\s*$', r'\1', expr)
    expr = re.sub(r'"(?:[^"\\]|\\.)*"', '""', expr)
    expr = re.sub(r'\{[^{}]*\}', '{}', expr)
    expr = re.sub(r'\[[^\]]*\]', '[]', expr)
    return re.sub(r'\b(by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)', ' ', expr)


def _metric_names(expr: str) -> set[str]:
    stripped = _strip(expr)
    names = set()
    for match in re.finditer(r'(?<![\w.$])([a-zA-Z_:][a-zA-Z0-9_:]*)\b(?!\s*\()', stripped):
        word = match.group(1)
        if word in _PROMQL_WORDS or re.fullmatch(r'\d+[smhdwy]?|e\d+', word):
            continue
        names.add(word)
    return names


def _label_names(expr: str) -> set[str]:
    expr_without_strings = re.sub(r'"(?:[^"\\]|\\.)*"', '""', re.sub(r'^label_values\((.*),\s*\w+\)\s*$', r'\1', expr))
    labels = set(re.findall(r'(\w+)\s*(?:=~|!~|!=|=)\s*""', expr_without_strings))
    for clause in re.findall(r'\b(?:by|without|on|ignoring|group_left|group_right)\s*\(([^)]*)\)', expr):
        labels |= {label.strip() for label in clause.split(',') if label.strip()}
    single = re.match(r'label_values\(.*,\s*(\w+)\)\s*$', expr)
    if single:
        labels.add(single.group(1))
    return labels


class TestTheNameTranslation:
    """What the collector's Prometheus exporter produced from these metrics (0.166.0, 2026-12-05)."""

    @pytest.mark.parametrize(
        ('name', 'kind', 'unit', 'expected'),
        [
            ('igni.model.tokens', 'counter', '{token}', 'igni_model_tokens_total'),
            ('igni.model.request.duration', 'histogram', 's', 'igni_model_request_duration_seconds'),
            ('igni.budget.utilization', 'gauge', '1', 'igni_budget_utilization_ratio'),
            ('igni.dependency.up', 'gauge', '1', 'igni_dependency_up_ratio'),
            ('igni.retention.last_success', 'gauge', 's', 'igni_retention_last_success_seconds'),
            ('igni.cloud.vm.memory.usage', 'gauge', 'By', 'igni_cloud_vm_memory_usage_bytes'),
            ('igni.decisions.active', 'updown', '{call}', 'igni_decisions_active'),
            ('igni_node_vm_cpu_seconds_total', 'counter', 's', 'igni_node_vm_cpu_seconds_total'),
            ('igni_node_vm_memory_used_bytes', 'gauge', 'By', 'igni_node_vm_memory_used_bytes'),
            ('igni_node_load1', 'gauge', '1', 'igni_node_load1_ratio'),
            ('igni_gateway_wake_ms', 'histogram', '', 'igni_gateway_wake_ms'),
            ('igni_gateway_wakes_total', 'counter', '', 'igni_gateway_wakes_total'),
            ('http.server.duration', 'histogram', 'ms', 'http_server_duration_milliseconds'),
            ('traces.span.metrics.calls', 'counter', '', 'traces_span_metrics_calls_total'),
            ('igni.app.run.time_to_first_event', 'histogram', 'ms', 'igni_app_run_time_to_first_event_milliseconds'),
        ],
    )
    def test_a_name_becomes_what_the_collector_writes(self, name, kind, unit, expected):
        assert gen.prometheus_name(name, kind, unit) == expected

    def test_an_attribute_becomes_a_label(self):
        assert gen.prometheus_label('igni.org.id') == 'igni_org_id'
        assert gen.prometheus_label('gen_ai.request.model') == 'gen_ai_request_model'


class TestEveryQueryNamesWhatTheComponentsSend:
    def test_the_parse_finds_metrics(self):
        names = set().union(*(_metric_names(expr) for _, expr in _promql()))

        assert 'igni_model_tokens_total' in names, 'the PromQL parse found nothing it should have'
        assert len(names) > 60, sorted(names)

    def test_every_metric_is_in_the_catalog(self):
        known = gen.known_series() | {'igni_model_price_per_million_tokens'}
        missing = sorted(
            f'{where}: {name}' for where, expr in _promql() for name in _metric_names(expr) if name not in known
        )

        assert not missing, (
            'these queries name metrics no component sends (as observability/catalog.yaml lists them). '
            f'The panel would draw an empty graph that reads as quiet: {missing}'
        )

    def test_every_label_is_an_attribute_the_metrics_carry(self):
        known = gen.known_labels() | {'currency', 'span_name', 'span_kind', 'status_code', '__name__'}
        missing = sorted(
            f'{where}: {label}' for where, expr in _promql() for label in _label_names(expr) if label not in known
        )

        assert not missing, f'these queries filter or group by labels nothing sets: {missing}'

    def test_every_legend_names_a_label_the_query_keeps(self):
        known = gen.known_labels() | {'span_name', 'status_code'}
        for dashboard in _dashboards():
            for panel in _panels(dashboard):
                for target in panel.get('targets', []):
                    if target.get('datasource', {}).get('type') != 'prometheus':
                        continue
                    for label in re.findall(r'\{\{\s*(\w+)\s*\}\}', target.get('legendFormat', '')):
                        assert label in known, f'{panel["title"]}: legend {{{{{label}}}}} is not a label'


class TestTheCatalogIsWhatIgniServerRecords:
    """igni server's entries, against the instruments and the /metrics bridge themselves."""

    @pytest.fixture
    def recorded(self) -> dict[str, tuple[str, str, set[str]]]:
        reader = InMemoryMetricReader()
        provider = MeterProvider(metric_readers=[reader])
        meters = IgniMeters()
        meters.bind(provider.get_meter('test'))
        try:
            meters.http_request(method='GET', route='/v1/x', status=200, seconds=0.1)
            meters.queue_wait(org='o1', seconds=1.0)
            meters.model_call(
                ModelCallReading(
                    api='chat', org_id='o1', producer_kind='app', producer_id='p', app_id='a', model='m',
                    connection_id='c', connection_kind='k', connection_scope='shared', connection_name='C', stream=True,
                    input_tokens=3, output_tokens=4, cache_read_tokens=1, cache_write_tokens=1, duration_s=1.0,
                )
            )  # fmt: skip
            meters.upstream_answered(
                UpstreamReading(
                    api='chat', connection_id='c', connection_kind='k', connection_scope='shared', model='m',
                    status=429, error_type='429', duration_s=0.5,
                )
            )  # fmt: skip
            expires = datetime.now(timezone.utc) + timedelta(minutes=5)
            meters.budget_checked(
                BudgetReading(
                    org_id='o1', model='m', period='day', limit='tokens', used=5, maximum=10, expires_at=expires
                )
            )
            meters.budget_refused(org_id='o1', model='m')
            meters.organisation_names([OrganisationName(org_id='o1', name='Acme')], fresh_for=timedelta(minutes=5))
            meters.decision_relayed(
                DecisionRelayReading(
                    org_id='o1', producer_kind='person', route='predict', status=200, attempts=1, duration_s=0.2
                )
            )
            meters.cloud_snapshot(
                CloudLiveReport(
                    taken_at=datetime.now(timezone.utc),
                    interval_s=30,
                    vms=[
                        LiveVm(
                            org_id='o1',
                            kind='person',
                            producer_id='p',
                            state='idle',
                            memory_used_mib=10,
                            network_in_bytes_per_s=1.0,
                            network_out_bytes_per_s=2.0,
                            disk_read_bytes_per_s=3.0,
                            disk_write_bytes_per_s=4.0,
                            disks=[LiveVmDisk(disk='volume', size_bytes=100, used_bytes=40, allocated_bytes=60)],
                        )
                    ],
                    nodes=[
                        LiveNode(
                            node_id='n',
                            vms=1,
                            memory_used_mib=10,
                            memory_capacity_mib=100,
                            cpu_pct=50.0,
                            cpus=4,
                            disks=[LiveNodeDisk(disk='data', size_bytes=1000, used_bytes=400, available_bytes=500)],
                        )
                    ],
                    waiting=[
                        LiveWaiter(
                            org_id='o1',
                            kind='app',
                            producer_id='a',
                            wake_class='live',
                            reason='org_limit',
                            position=1,
                            since=datetime.now(timezone.utc) - timedelta(minutes=2),
                        )
                    ],
                ),
                fresh_for=timedelta(minutes=5),
            )
            data = reader.get_metrics_data()
        finally:
            meters.unbind()
        found: dict[str, tuple[str, str, set[str]]] = {}
        for resource in data.resource_metrics:
            for scope in resource.scope_metrics:
                for metric in scope.metrics:
                    kind = {Sum: 'counter', Histogram: 'histogram', Gauge: 'gauge'}[type(metric.data)]
                    keys = set().union(*(set(point.attributes) for point in metric.data.data_points))
                    found[metric.name] = (kind, metric.unit, keys)
        return found

    def test_every_instrument_is_in_the_catalog_as_recorded(self, recorded):
        catalog = {m['name']: m for m in _catalog()['igni-server']['metrics']}
        for name, (kind, unit, keys) in recorded.items():
            assert name in catalog, f'{name} is recorded and missing from observability/catalog.yaml'
            entry = catalog[name]
            assert (entry['type'], entry['unit']) == (kind, unit), f'{name}: catalog {entry}, code {kind} {unit}'
            assert keys <= set(
                entry['attributes']
            ), f'{name} carries {keys - set(entry["attributes"])} the catalog lacks'

    def test_every_bridged_series_is_in_the_catalog(self):
        catalog = {m['name']: m for m in _catalog()['igni-server']['metrics']}
        for metric in BRIDGED_METRICS:
            assert metric.otel in catalog, f'{metric.otel} is bridged from /metrics and missing from the catalog'
            entry = catalog[metric.otel]
            assert (entry['type'], entry['unit']) == (metric.kind, metric.unit), metric.otel
            keys = set(metric.labels.values()) | set(metric.constant)
            assert keys == set(entry['attributes']), f'{metric.otel}: catalog {entry["attributes"]}, code {keys}'

    def test_the_catalog_lists_nothing_igni_server_does_not_record(self, recorded):
        bridged = {metric.otel for metric in BRIDGED_METRICS}
        ghosts = [m['name'] for m in _catalog()['igni-server']['metrics'] if m['name'] not in set(recorded) | bridged]

        assert not ghosts, f'the catalog lists {ghosts} for igni server, which records no such metric'


# The other components' documentation, in checkouts named by these variables
# (`make observability-check-siblings` sets them). Without one the check skips:
# CI has no siblings, and a sibling on another branch is not this one's contract.
_SIBLINGS = {
    'igni-decisions': ('IGNI_CORE_DIR', 'docs/CONFIGURATION.md'),
    'igni': ('IGNI_CORE_DIR', 'docs/CONFIGURATION.md'),
    'igni-gateway': ('IGNI_CLOUDVM_DIR', 'docs/site-src/opentelemetry.md'),
    'igni-node-agent': ('IGNI_CLOUDVM_DIR', 'docs/site-src/opentelemetry.md'),
    'extension': ('IGNI_SDK_DIR', 'docs/site/igni-extension/guides.md'),
    'artifacts': ('IGNI_ARTIFACTS_DIR', 'docs/opentelemetry.md'),
    'igni-artifacts-embedder': ('IGNI_ARTIFACTS_DIR', 'docs/opentelemetry.md'),
}


@pytest.mark.parametrize('component', sorted(_SIBLINGS))
def test_a_sibling_documents_every_metric_the_catalog_lists_for_it(component):
    variable, doc = _SIBLINGS[component]
    if not os.environ.get(variable):
        pytest.skip(f'{variable} names no checkout')
    path = pathlib.Path(os.environ[variable]) / doc
    text = path.read_text()
    if component == 'extension':
        text += (path.parent.parent / 'igni-service/guides.md').read_text()
    undocumented = [
        m['name'] for m in _catalog()[component]['metrics'] if m['name'] not in text and not m.get('semconv')
    ]

    assert not undocumented, f'{component} no longer documents {undocumented} in {path}: renamed or removed?'


class TestTheDashboardsAreUsable:
    def test_there_is_one_per_area(self):
        titles = {d['title'] for d in _dashboards()}

        assert titles == {
            'igni · Overview',
            'igni · Models & cost',
            'igni · Agents & tools',
            'igni · Cloud workspaces & Fleet',
            'igni · Extensions',
            'igni · Artifacts',
            'igni · App sessions',
            'igni · Trace explorer',
        }, titles

    def test_uids_are_unique_and_do_not_collide_with_the_metrics_overview(self):
        uids = [d['uid'] for d in _dashboards()]
        legacy = json.loads((_ROOT / 'charts/igni/files/dashboard.json').read_text())['uid']

        assert len(set(uids)) == len(uids), uids
        assert legacy not in uids, f'{legacy} is the /metrics overview chart users already import'
        assert all(uid.startswith('igni-otel-') for uid in uids), uids

    def test_they_use_the_current_schema_and_core_panels_only(self):
        for dashboard in _dashboards():
            assert dashboard['schemaVersion'] == gen.SCHEMA_VERSION, dashboard['title']
            kinds = {p['type'] for p in dashboard['panels']}
            assert kinds <= _CORE_PANELS, f'{dashboard["title"]} needs a plugin: {kinds - _CORE_PANELS}'

    def test_every_panel_says_what_it_means(self):
        for dashboard in _dashboards():
            for panel in _panels(dashboard):
                if panel['type'] == 'text':
                    continue
                assert len(panel.get('description', '')) > 80, f'{dashboard["title"]} / {panel["title"]}'

    def test_every_metric_igni_server_records_has_a_panel(self):
        """A metric igni server sends that no panel draws is one a customer collects and never sees.

        The series bridged from /metrics are read on the metrics overview (charts/igni/files/dashboard.json)
        and by the alert rules, so they are not held to it.
        """
        bridged = {metric.otel for metric in BRIDGED_METRICS}
        drawn = {
            name
            for dashboard in _dashboards()
            for panel in _panels(dashboard)
            for target in panel.get('targets', [])
            if target.get('datasource', {}).get('type') == 'prometheus'
            for name in _metric_names(target.get('expr', ''))
        }
        undrawn = []
        for metric in _catalog()['igni-server']['metrics']:
            if metric['name'] in bridged:
                continue
            base = gen.prometheus_name(metric['name'], metric['type'], metric.get('unit', ''))
            names = {f'{base}_bucket', f'{base}_sum', f'{base}_count'} if metric['type'] == 'histogram' else {base}
            if not names & drawn:
                undrawn.append(base)

        assert not undrawn, f'no dashboard panel queries these igni server metrics: {undrawn}'

    def test_every_datasource_is_a_variable(self):
        """A datasource uid written into a dashboard imports as "datasource not found" everywhere else."""
        for dashboard in _dashboards():
            names = {v['name'] for v in dashboard['templating']['list']}
            for panel in _panels(dashboard):
                for holder in [panel] + panel.get('targets', []):
                    uid = holder.get('datasource', {}).get('uid')
                    if uid is None:
                        continue
                    assert re.fullmatch(r'\$\{(\w+)\}', uid), f'{panel["title"]}: datasource {uid}'
                    assert uid[2:-1] in names, f'{dashboard["title"]}: {uid} is not a variable there'

    def test_every_variable_a_query_uses_is_defined(self):
        builtins = {'__rate_interval', '__range', '__auto', '__interval', '__all'}
        for dashboard in _dashboards():
            names = {v['name'] for v in dashboard['templating']['list']} | builtins
            text = json.dumps(dashboard['panels']) + json.dumps(dashboard['templating'])
            grafanas = {'__field', '__series', '__value', '__data', '__url_time_range'}
            used = set(re.findall(r'\$\{?([A-Za-z_]\w*)', text)) - grafanas
            assert used <= names, f'{dashboard["title"]} uses undefined variables {used - names}'

    def test_panels_fit_the_grid_without_overlapping(self):
        for dashboard in _dashboards():
            taken: set[tuple[int, int]] = set()
            for panel in dashboard['panels']:
                pos = panel['gridPos']
                assert pos['x'] + pos['w'] <= 24, f'{dashboard["title"]} / {panel["title"]} runs off the grid'
                cells = {
                    (x, y) for x in range(pos['x'], pos['x'] + pos['w']) for y in range(pos['y'], pos['y'] + pos['h'])
                }
                assert not cells & taken, f'{dashboard["title"]} / {panel["title"]} overlaps another panel'
                taken |= cells

    def test_an_organisation_or_connection_shows_by_name_falling_back_to_its_id(self):
        """Every query grouped by an org or connection id joins its info metric's name, and keeps an unnamed row."""
        for key, name, info in (
            ('igni_org_id', 'igni_org_name', 'igni_org_info'),
            ('igni_connection_id', 'igni_connection_name', 'igni_connection_info'),
        ):
            for dashboard in _dashboards():
                for panel in _panels(dashboard):
                    for target in panel.get('targets', []):
                        expr, legend = target.get('expr', ''), target.get('legendFormat', '')
                        shown = key in legend or name in legend or panel['type'] == 'table'
                        if not (shown and re.search(rf'\bby \([^)]*\b{key}\b', expr)):
                            continue
                        where = f'{dashboard["title"]} / {panel["title"]}'
                        assert f'group_left ({name}) topk by ({key}) (1, max by ({key}, {name}) ({info}' in expr, where
                        assert 'label_replace(' in expr and f'unless on ({key})' in expr, f'{where}: no fallback'
                        assert f'{{{{{key}}}}}' not in legend, f'{where}: legend shows the id'

    def test_an_organisation_selector_lists_names_and_filters_by_id(self):
        for dashboard in _dashboards():
            for variable in dashboard['templating']['list']:
                if variable['name'] in ('org', 'connection'):
                    assert variable['definition'].startswith('query_result('), dashboard['title']
                    assert '(?<value>' in variable['regex'] and '(?<text>' in variable['regex'], dashboard['title']

    def test_a_list_panel_names_every_row_in_full_at_a_reading_size(self):
        for dashboard in _dashboards():
            for panel in _panels(dashboard):
                if panel['type'] != 'bargauge':
                    continue
                options = panel['options']
                assert options['namePlacement'] == 'top', panel['title']
                assert options['sizing'] == 'manual', panel['title']
                assert options['text']['titleSize'] <= 14 and options['text']['valueSize'] <= 14, panel['title']

    def test_a_trace_opens_on_the_trace_explorer_not_in_explore(self):
        """A Viewer has no Explore; Grafana sends one who follows an Explore link to the home dashboard."""
        explorer = next(d for d in _dashboards() if d['uid'] == 'igni-otel-traces')
        assert any(p['type'] == 'traces' and p['targets'][0]['query'] == '$trace' for p in _panels(explorer))
        assert 'trace' in {v['name'] for v in explorer['templating']['list']}
        for dashboard in _dashboards():
            for panel in _panels(dashboard):
                if panel.get('datasource', {}).get('type') == 'tempo' and panel['type'] == 'table':
                    links = {
                        o['matcher']['options']: [prop['value'] for prop in o['properties'] if prop['id'] == 'links']
                        for o in panel['fieldConfig']['overrides']
                    }
                    assert links['traceID'][0] is None, 'Tempo\'s own Explore link is cleared first'
                    assert links['traceID'][1][0]['url'].startswith('/d/igni-otel-traces/'), panel['title']
        datasources = yaml.safe_load((_ROOT / 'observability/grafana/provisioning/datasources/igni.yaml').read_text())
        by_uid = {d['uid']: d for d in datasources['datasources']}
        (exemplar,) = by_uid['igni-prometheus']['jsonData']['exemplarTraceIdDestinations']
        (derived,) = by_uid['igni-loki']['jsonData']['derivedFields']
        for link in (exemplar, derived):
            assert link['url'].startswith('/d/igni-otel-traces/') and 'datasourceUid' not in link

    def test_they_link_to_each_other(self):
        for dashboard in _dashboards():
            assert gen.TAG in dashboard['tags']
            assert any(link.get('tags') == [gen.TAG] for link in dashboard['links']), dashboard['title']


#: The capacity rules that page for room running out (docs/observability.md §6).
_CAPACITY_RULES = {
    'IgniNodeRefusingStarts',
    'IgniCloudOutOfRoom',
    'IgniBalloonGrowsRefused',
    'IgniNodeMemoryThrashing',
    'IgniNodeNearReserve',
    'IgniNodeBelowReserve',
    'IgniVmsKilledOom',
    'IgniWakesTurnedAway',
    'IgniQueueWaitLong',
    'IgniQueueTimeouts',
}
#: All sixteen, each with a promtool test (observability/prometheus/rules/tests/capacity.test.yaml).
_EVERY_CAPACITY_RULE = _CAPACITY_RULES | {
    'IgniBalloonGrowsPartial',
    'IgniNodeMemoryPressure',
    'IgniNodeOvercommitted',
    'IgniVmsKilled',
    'IgniWakesWaiting',
    'IgniOrgQueueBacklog',
}


def _seconds(duration: str) -> int:
    """A collector duration such as `15s`, `5m` or `1h`, in seconds."""
    number, unit = re.fullmatch(r'(\d+)([smh])', duration).groups()
    return int(number) * {'s': 1, 'm': 60, 'h': 3600}[unit]


class TestTheAlertRules:
    def _rules(self) -> list[dict]:
        return [
            rule for path in _RULES for group in yaml.safe_load(path.read_text())['groups'] for rule in group['rules']
        ]

    def test_they_cover_the_failures_that_matter(self):
        names = {rule['alert'] for rule in self._rules()}

        assert {
            'IgniUpstreamRateLimited',
            'IgniUpstreamFailing',
            'IgniDecisionsSlow',
            'IgniVmWakesFailing',
            'IgniNodeMemoryPressure',
            'IgniBudgetNearlySpent',
            'IgniAuditWriteFailing',
        } <= names, names
        assert _CAPACITY_RULES <= names, _CAPACITY_RULES - names

    def test_each_capacity_rule_has_a_promtool_test_that_fires_it(self):
        tests = yaml.safe_load((_ROOT / 'observability/prometheus/rules/tests/capacity.test.yaml').read_text())
        firing = {
            check['alertname'] for test in tests['tests'] for check in test['alert_rule_test'] if check['exp_alerts']
        }
        quiet = {
            check['alertname']
            for test in tests['tests']
            for check in test['alert_rule_test']
            if not check['exp_alerts']
        }
        assert _EVERY_CAPACITY_RULE <= firing, _EVERY_CAPACITY_RULE - firing
        assert _EVERY_CAPACITY_RULE <= quiet, _EVERY_CAPACITY_RULE - quiet

    def test_each_capacity_rule_says_what_to_do(self):
        """A capacity page names an action: add, lower, raise, drain, suspend or plan."""
        for rule in self._rules():
            if rule['alert'] in _EVERY_CAPACITY_RULE:
                words = set(re.findall(r'[a-z]+', rule['annotations']['description'].lower()))
                assert words & {'add', 'lower', 'raise', 'drain', 'suspend', 'plan'}, rule['alert']

    def test_a_service_that_falls_silent_can_be_seen_to(self):
        """A rule waiting for a service's target_info to go needs the collector to let every series of it expire."""
        collector = yaml.safe_load((_ROOT / 'observability/collector/otel-collector.yaml').read_text())
        waiting = [
            rule['alert'] for rule in self._rules() if re.search(r'absent(_over_time)?\(target_info', rule['expr'])
        ]
        span_metrics = collector['connectors']['span_metrics'].get('metrics_expiration')
        exporter = collector['exporters']['prometheus']['metric_expiration']

        assert waiting
        assert span_metrics, f'span metrics never expire, so {waiting} never fire'
        assert _seconds(span_metrics) <= _seconds(exporter), (span_metrics, exporter)

    def test_every_alert_can_be_acted_on(self):
        for rule in self._rules():
            assert 'for' in rule, f'{rule["alert"]} has no `for:` window'
            assert rule['labels'].get('severity') in ('critical', 'warning', 'info'), rule['alert']
            assert len(rule['annotations'].get('description', '')) > 120, rule['alert']
            assert rule['annotations'].get('summary'), rule['alert']

    def test_shared_names_mean_the_same_failure_as_the_metrics_file(self):
        """Load one file or the other: a rule both have must page for the same thing."""
        legacy = {
            rule['alert']
            for group in yaml.safe_load((_ROOT / 'charts/igni/files/alerts.yaml').read_text())['groups']
            for rule in group['rules']
        }
        shared = legacy & {rule['alert'] for rule in self._rules()}

        assert {'IgniAuditWriteFailing', 'IgniDependencyDown', 'IgniDbPoolExhausted'} <= shared, shared


class TestTheGeneratedFilesAreCurrent:
    def test_the_dashboards_and_the_charts_copies_are_what_the_generator_writes(self):
        result = subprocess.run([sys.executable, str(_GENERATOR), '--check'], cwd=_ROOT, capture_output=True, text=True)

        assert result.returncode == 0, (
            'observability/grafana/dashboards or charts/igni/files/observability differ from what '
            f'tools/gen_observability.py writes; run it.\n{result.stderr}'
        )


_HELM = shutil.which('helm')
_CHART_VALUES = [
    '--set', 'image.repository=registry.example.com/igni/igni-api',
    '--set', 'portalImage.repository=registry.example.com/igni/portal',
    '--set', 'postgres.host=pg.internal',
    '--set', 'redis.host=redis.internal',
    '--set', 'secrets.secretEncryptionKey=DUuX49F9ROzfR-UMMTjm65pV86qN7IyUSzC0gkFQDh0=',
    '--set', 'urls.publicBase=https://igni.example.com',
]  # fmt: skip


def _render(*extra: str) -> list[dict]:
    result = subprocess.run(
        [_HELM or 'helm', 'template', 'igni', str(_ROOT / 'charts/igni'), *_CHART_VALUES, *extra],
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stderr
    return [doc for doc in yaml.safe_load_all(result.stdout) if doc]


@pytest.mark.skipif(_HELM is None, reason='helm is not installed')
class TestTheChartShipsTheDashboards:
    def _dashboards(self, manifests: list[dict]) -> list[dict]:
        return [m for m in manifests if m['kind'] == 'ConfigMap' and '-dashboard-' in m['metadata']['name']]

    def test_they_are_off_by_default(self):
        manifests = _render()

        assert not self._dashboards(manifests)
        assert not [m for m in manifests if m['kind'] == 'PrometheusRule']

    def test_on_there_is_one_configmap_per_dashboard_with_the_sidecar_label(self):
        rendered = self._dashboards(
            _render(
                '--set', 'grafanaDashboards.enabled=true',
                '--set', 'grafanaDashboards.namespace=monitoring',
                '--set', 'grafanaDashboards.annotations.grafana_folder=igni',
            )
        )  # fmt: skip

        assert len(rendered) == len(_DASHBOARDS), [m['metadata']['name'] for m in rendered]
        for configmap in rendered:
            assert configmap['metadata']['labels']['grafana_dashboard'] == '1'
            assert configmap['metadata']['namespace'] == 'monitoring'
            assert configmap['metadata']['annotations'] == {'grafana_folder': 'igni'}
            ((name, body),) = configmap['data'].items()
            assert json.loads(body) == json.loads((_ROOT / 'observability/grafana/dashboards' / name).read_text())

    def test_the_rules_render_as_a_prometheus_rule(self):
        rules = [m for m in _render('--set', 'monitoring.otelRule.enabled=true') if m['kind'] == 'PrometheusRule']

        assert len(rules) == 1, rules
        shipped = yaml.safe_load((_ROOT / 'observability/prometheus/rules/igni-otel.yaml').read_text())
        assert rules[0]['spec'] == shipped

    def test_the_metrics_overview_is_unchanged_beside_them(self):
        manifests = _render('--set', 'monitoring.dashboard.enabled=true', '--set', 'grafanaDashboards.enabled=true')
        legacy = [m for m in manifests if m['kind'] == 'ConfigMap' and m['metadata']['name'].endswith('-dashboard')]

        assert len(legacy) == 1
        assert 'igni-overview.json' in legacy[0]['data']
