"""Writes the Grafana dashboards in observability/grafana/dashboards and their copies in the chart.

    python tools/gen_observability.py            write them
    python tools/gen_observability.py --check    refuse to write; exit 1 if a committed file differs

Every query names metrics from observability/catalog.yaml in the Prometheus
name the collector's Prometheus exporter gives them (`prometheus_name`), and
the alert rules in observability/prometheus/rules are copied into the chart
beside the dashboards, so the chart and the compose stack ship the same files.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
from typing import Any

import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
OBSERVABILITY = ROOT / 'observability'
CATALOG = OBSERVABILITY / 'catalog.yaml'
DASHBOARDS = OBSERVABILITY / 'grafana' / 'dashboards'
RULES = OBSERVABILITY / 'prometheus' / 'rules'
CHART_FILES = ROOT / 'charts' / 'igni' / 'files' / 'observability'

SCHEMA_VERSION = 42
TAG = 'igni-otel'

# ── OTLP → Prometheus names ────────────────────────────────────────────────
#
# The collector's Prometheus exporter (and prometheusremotewrite) with
# `add_metric_suffixes: true`: dots and other characters become `_`, a unit
# becomes a suffix unless the name already has that word, a gauge in unit
# `1` gains `_ratio`, and a monotonic counter ends in `_total`. Histograms
# are then queried as `_bucket`, `_sum` and `_count`.

_UNIT_WORDS = {
    's': 'seconds',
    'ms': 'milliseconds',
    'us': 'microseconds',
    'ns': 'nanoseconds',
    'min': 'minutes',
    'h': 'hours',
    'd': 'days',
    'By': 'bytes',
    'KiBy': 'kibibytes',
    'MiBy': 'mebibytes',
    'GiBy': 'gibibytes',
    '%': 'percent',
}


def prometheus_label(key: str) -> str:
    """An attribute key as a Prometheus label: `igni.org.id` → `igni_org_id`."""
    label = re.sub(r'[^a-zA-Z0-9_]', '_', key)
    label = re.sub(r'__+', '_', label)
    return f'key_{label}' if label[0].isdigit() else label


def prometheus_name(name: str, kind: str, unit: str) -> str:
    """The name the collector's Prometheus exporter gives an OTLP metric."""
    tokens = [t for t in re.split(r'[^a-zA-Z0-9:]+', name) if t]
    unit = re.sub(r'\{[^}]*\}', '', unit or '').strip()
    main, _, per = unit.partition('/')
    word = _UNIT_WORDS.get(main, main if main not in ('1', '') else '')
    if word and word not in tokens:
        tokens.append(word)
    if per:
        per_word = {'s': 'second', 'm': 'minute', 'h': 'hour', 'd': 'day'}.get(per, per)
        if per_word not in tokens:
            tokens += ['per', per_word]
    if kind == 'counter':
        tokens = [t for t in tokens if t != 'total'] + ['total']
    if kind == 'gauge' and main == '1' and 'ratio' not in tokens:
        tokens.append('ratio')
    joined = '_'.join(tokens)
    return f'_{joined}' if joined[0].isdigit() else joined


def catalog() -> dict[str, Any]:
    return yaml.safe_load(CATALOG.read_text())


def known_series() -> set[str]:
    """Every series name a query may use: each metric's Prometheus name, and a histogram's three parts."""
    names = {'target_info'}
    for component in catalog()['components'].values():
        for metric in component['metrics']:
            base = prometheus_name(metric['name'], metric['type'], metric.get('unit', ''))
            if metric['type'] == 'histogram':
                names |= {f'{base}_bucket', f'{base}_sum', f'{base}_count'}
            else:
                names.add(base)
    return names


def known_labels() -> set[str]:
    """Every label a query may use: each attribute's Prometheus label, and what Prometheus and the exporter add."""
    labels = {'job', 'instance', 'le', 'deployment_environment_name', 'igni_extension_id', 'igni_app_host'}
    labels |= {'service_name', 'service_version', 'service_namespace', 'otel_scope_name'}
    for component in catalog()['components'].values():
        for metric in component['metrics']:
            labels |= {prometheus_label(key) for key in metric.get('attributes', [])}
    return labels


# ── Panels ─────────────────────────────────────────────────────────────────

PROM = {'type': 'prometheus', 'uid': '${datasource}'}
TEMPO = {'type': 'tempo', 'uid': '${traces}'}
LOKI = {'type': 'loki', 'uid': '${logs}'}

# Every Prometheus query carries the environment filter. `=~".*"` also
# matches a series with no such label, for a collector that does not set it.
ENV = 'deployment_environment_name=~"$env"'


class Layout:
    """Places panels left to right in a 24-column grid, wrapping rows."""

    def __init__(self) -> None:
        self.panels: list[dict[str, Any]] = []
        self.x = 0
        self.y = 0
        self.row_height = 0
        self._next_id = 1

    def row(self, title: str) -> None:
        self._wrap()
        self.panels.append(
            {
                'type': 'row',
                'title': title,
                'id': self._id(),
                'collapsed': False,
                'panels': [],
                'gridPos': {'h': 1, 'w': 24, 'x': 0, 'y': self.y},
            }
        )
        self.y += 1

    def add(self, panel: dict[str, Any], w: int = 12, h: int = 9) -> None:
        if self.x + w > 24:
            self._wrap()
        panel['id'] = self._id()
        panel['gridPos'] = {'h': h, 'w': w, 'x': self.x, 'y': self.y}
        self.panels.append(panel)
        self.x += w
        self.row_height = max(self.row_height, h)

    def _wrap(self) -> None:
        if self.x:
            self.y += self.row_height
        self.x = 0
        self.row_height = 0

    def _id(self) -> int:
        value = self._next_id
        self._next_id += 1
        return value


def _prom_targets(queries: list[tuple[str, str]], *, instant: bool = False, exemplar: bool = False) -> list[dict]:
    targets = []
    for n, (expr, legend) in enumerate(queries):
        target: dict[str, Any] = {'refId': chr(65 + n), 'datasource': PROM, 'expr': expr, 'legendFormat': legend}
        if instant:
            target |= {'instant': True, 'range': False, 'format': 'table' if legend == '__table' else 'time_series'}
            if legend == '__table':
                target['legendFormat'] = ''
        else:
            target |= {'range': True, 'instant': False}
        if exemplar:
            target['exemplar'] = True
        targets.append(target)
    return targets


def _thresholds(steps: list[tuple[float | None, str]] | None) -> dict[str, Any]:
    steps = steps or [(None, 'green')]
    return {'mode': 'absolute', 'steps': [{'color': color, 'value': value} for value, color in steps]}


def timeseries(
    title: str,
    description: str,
    queries: list[tuple[str, str]],
    *,
    unit: str = 'short',
    stack: bool = False,
    exemplar: bool = False,
    min_zero: bool = True,
    legend_calcs: tuple[str, ...] = ('mean', 'max'),
    thresholds: list[tuple[float | None, str]] | None = None,
    overrides: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    custom: dict[str, Any] = {
        'drawStyle': 'line',
        'lineWidth': 1,
        'fillOpacity': 25 if stack else 8,
        'gradientMode': 'opacity',
        'showPoints': 'never',
        'spanNulls': False,
        'stacking': {'mode': 'normal' if stack else 'none', 'group': 'A'},
        'axisSoftMin': 0 if min_zero else None,
    }
    if thresholds:
        custom['thresholdsStyle'] = {'mode': 'dashed'}
    return {
        'type': 'timeseries',
        'title': title,
        'description': description,
        'datasource': PROM,
        'targets': _prom_targets(queries, exemplar=exemplar),
        'fieldConfig': {
            'defaults': {
                'unit': unit,
                'color': {'mode': 'palette-classic'},
                'custom': {k: v for k, v in custom.items() if v is not None},
                'thresholds': _thresholds(thresholds),
            },
            'overrides': overrides or [],
        },
        'options': {
            # A list, not a table: a table legend cuts a long model or organisation name to fit its columns.
            'legend': {'displayMode': 'list', 'placement': 'bottom', 'calcs': list(legend_calcs), 'showLegend': True},
            'tooltip': {'mode': 'multi', 'sort': 'desc'},
        },
    }


def stat(
    title: str,
    description: str,
    queries: list[tuple[str, str]],
    *,
    unit: str = 'short',
    thresholds: list[tuple[float | None, str]] | None = None,
    mappings: list[dict[str, Any]] | None = None,
    graph: bool = True,
    decimals: int | None = None,
    no_value: str | None = None,
) -> dict[str, Any]:
    defaults: dict[str, Any] = {
        'unit': unit,
        'color': {'mode': 'thresholds'},
        'thresholds': _thresholds(thresholds),
        'mappings': mappings or [],
    }
    if decimals is not None:
        defaults['decimals'] = decimals
    if no_value is not None:
        defaults['noValue'] = no_value
    return {
        'type': 'stat',
        'title': title,
        'description': description,
        'datasource': PROM,
        'targets': _prom_targets(queries),
        'fieldConfig': {'defaults': defaults, 'overrides': []},
        'options': {
            'reduceOptions': {'calcs': ['lastNotNull'], 'fields': '', 'values': False},
            'colorMode': 'background' if thresholds else 'value',
            'graphMode': 'area' if graph else 'none',
            'justifyMode': 'auto',
            'textMode': 'auto',
            'orientation': 'auto',
            'wideLayout': True,
            'showPercentChange': False,
        },
    }


def bargauge(
    title: str,
    description: str,
    queries: list[tuple[str, str]],
    *,
    unit: str = 'short',
    thresholds: list[tuple[float | None, str]] | None = None,
    maximum: float | None = None,
) -> dict[str, Any]:
    defaults: dict[str, Any] = {
        'unit': unit,
        # The name even on a single row: a filter down to one organisation still says which one it is.
        'displayName': '${__series.name}',
        'color': {'mode': 'thresholds' if thresholds else 'continuous-BlPu'},
        'thresholds': _thresholds(thresholds),
        'min': 0,
    }
    if maximum is not None:
        defaults['max'] = maximum
    return {
        'type': 'bargauge',
        'title': title,
        'description': description,
        'datasource': PROM,
        'targets': _prom_targets(queries, instant=True),
        'fieldConfig': {'defaults': defaults, 'overrides': []},
        # Each name on its own line above its bar, so a long model or organisation name is never cut, and
        # text at a reading size rather than grown to fill the panel.
        'options': {
            'displayMode': 'gradient',
            'orientation': 'horizontal',
            'reduceOptions': {'calcs': ['lastNotNull'], 'fields': '', 'values': False},
            'showUnfilled': True,
            'valueMode': 'text',
            'namePlacement': 'top',
            'sizing': 'manual',
            # The name's line is part of each row's height: 13 px text over a bar of about 14 px.
            'minVizHeight': 34,
            'maxVizHeight': 36,
            'minVizWidth': 8,
            'text': {'titleSize': 13, 'valueSize': 13},
        },
    }


def table(
    title: str,
    description: str,
    queries: list[tuple[str, str]],
    *,
    columns: dict[str, str],
    units: dict[str, str] | None = None,
    sort_by: str | None = None,
    thresholds: dict[str, list[tuple[float | None, str]]] | None = None,
    mappings: dict[str, list[dict[str, Any]]] | None = None,
    join_on: str | None = None,
    widths: dict[str, int] | None = None,
    filterable: bool = True,
) -> dict[str, Any]:
    """Instant queries joined on their labels (or on `join_on`); `columns` maps a field to its header."""
    overrides: list[dict[str, Any]] = []
    for field, width in (widths or {}).items():
        overrides.append(
            {'matcher': {'id': 'byName', 'options': field}, 'properties': [{'id': 'custom.width', 'value': width}]}
        )
    for field, unit in (units or {}).items():
        overrides.append({'matcher': {'id': 'byName', 'options': field}, 'properties': [{'id': 'unit', 'value': unit}]})
    for field, steps in (thresholds or {}).items():
        overrides.append(
            {
                'matcher': {'id': 'byName', 'options': field},
                'properties': [
                    {'id': 'thresholds', 'value': _thresholds(steps)},
                    {'id': 'custom.cellOptions', 'value': {'type': 'color-background', 'mode': 'basic'}},
                ],
            }
        )
    for field, field_mappings in (mappings or {}).items():
        overrides.append(
            {'matcher': {'id': 'byName', 'options': field}, 'properties': [{'id': 'mappings', 'value': field_mappings}]}
        )
    excluded = {'Time': True}
    first = next(iter(columns))
    overrides.insert(
        0, {'matcher': {'id': 'byName', 'options': first}, 'properties': [{'id': 'custom.wrapText', 'value': True}]}
    )
    return {
        'type': 'table',
        'title': title,
        'description': description,
        'datasource': PROM,
        'targets': _prom_targets([(q, '__table') for q, _ in queries], instant=True),
        'transformations': [
            (
                {'id': 'joinByField', 'options': {'byField': join_on, 'mode': 'outer'}}
                if join_on
                else {'id': 'merge', 'options': {}}
            ),
            {
                'id': 'organize',
                'options': {
                    'excludeByName': excluded,
                    'includeByName': {field: True for field in columns},
                    'indexByName': {field: i for i, field in enumerate(columns)},
                    'renameByName': columns,
                },
            },
        ],
        'fieldConfig': {
            # Narrow number columns, and the first column's names wrapped rather than cut: nothing off the panel's edge.
            'defaults': {
                'custom': {'align': 'auto', 'cellOptions': {'type': 'auto'}, 'filterable': filterable, 'minWidth': 70}
            },
            'overrides': overrides,
        },
        'options': {
            'showHeader': True,
            'cellHeight': 'sm',
            'sortBy': [{'displayName': columns[sort_by], 'desc': True}] if sort_by else [],
            'footer': {'show': False, 'reducer': ['sum'], 'fields': ''},
        },
    }


#: Where a trace opens: the Trace explorer's trace panel, which needs no Explore permission (a Viewer has
#: none, and Grafana sends one who follows an Explore link to the home dashboard instead).
TRACE_URL = '/d/igni-otel-traces/igni-trace-explorer?var-trace={trace}&${{__url_time_range}}&${{traces:queryparam}}'


def _trace_link(trace: str) -> list[dict[str, Any]]:
    """Tempo's own link to Explore taken off (an override's links add to it; a null one clears it), then ours."""
    return [
        {'id': 'links', 'value': None},
        {'id': 'links', 'value': [{'title': 'Open the trace', 'url': TRACE_URL.format(trace=trace)}]},
    ]


def traces_table(title: str, description: str, traceql: str, *, limit: int = 20) -> dict[str, Any]:
    return {
        'type': 'table',
        'title': title,
        'description': description,
        'datasource': TEMPO,
        'targets': [
            {
                'refId': 'A',
                'datasource': TEMPO,
                'queryType': 'traceql',
                'query': traceql,
                'limit': limit,
                'spss': 5,
                'tableType': 'traces',
                'filters': [],
            }
        ],
        'fieldConfig': {
            'defaults': {'custom': {'align': 'auto', 'cellOptions': {'type': 'auto'}}},
            # Tempo links a trace id, and a span id under it, to Explore; these open the trace here instead.
            'overrides': [
                {'matcher': {'id': 'byName', 'options': 'traceID'}, 'properties': _trace_link('${__value.raw}')},
                {
                    'matcher': {'id': 'byName', 'options': 'spanID'},
                    'properties': _trace_link('${__data.fields.traceIdHidden}'),
                },
            ],
        },
        'options': {
            'showHeader': True,
            'cellHeight': 'sm',
            'footer': {'show': False, 'reducer': ['sum'], 'fields': ''},
        },
    }


def trace_view(title: str, description: str) -> dict[str, Any]:
    """The trace ``$trace`` names, with its spans, attributes and each span's log lines."""
    return {
        'type': 'traces',
        'title': title,
        'description': description,
        'datasource': TEMPO,
        'targets': [{'refId': 'A', 'datasource': TEMPO, 'queryType': 'traceql', 'query': '$trace', 'limit': 1}],
        'options': {},
    }


def service_map(title: str, description: str) -> dict[str, Any]:
    return {
        'type': 'nodeGraph',
        'title': title,
        'description': description,
        'datasource': TEMPO,
        'targets': [{'refId': 'A', 'datasource': TEMPO, 'queryType': 'serviceMap', 'serviceMapQuery': ''}],
        'options': {'nodes': {}, 'edges': {}, 'zoomMode': 'cooperative'},
    }


def logs(title: str, description: str, logql: str) -> dict[str, Any]:
    return {
        'type': 'logs',
        'title': title,
        'description': description,
        'datasource': LOKI,
        'targets': [{'refId': 'A', 'datasource': LOKI, 'expr': logql, 'queryType': 'range', 'editorMode': 'code'}],
        'options': {
            'showTime': True,
            'showLabels': False,
            'showCommonLabels': False,
            'wrapLogMessage': True,
            'prettifyLogMessage': False,
            'enableLogDetails': True,
            'enableInfiniteScrolling': False,
            'dedupStrategy': 'none',
            'sortOrder': 'Descending',
        },
    }


def log_volume(title: str, description: str, logql: str, legend: str) -> dict[str, Any]:
    panel = timeseries(title, description, [], unit='short', stack=True)
    panel['datasource'] = LOKI
    panel['targets'] = [
        {
            'refId': 'A',
            'datasource': LOKI,
            'expr': logql,
            'legendFormat': legend,
            'queryType': 'range',
            'editorMode': 'code',
        }
    ]
    panel['fieldConfig']['defaults']['custom']['drawStyle'] = 'bars'
    panel['fieldConfig']['defaults']['custom']['fillOpacity'] = 70
    return panel


def text(content: str) -> dict[str, Any]:
    return {
        'type': 'text',
        'title': '',
        'options': {'mode': 'markdown', 'content': content.strip()},
        'transparent': True,
    }


# ── Variables ──────────────────────────────────────────────────────────────


def datasource_var(name: str, label: str, kind: str) -> dict[str, Any]:
    return {
        'type': 'datasource',
        'name': name,
        'label': label,
        'query': kind,
        'current': {},
        'hide': 0,
        'refresh': 1,
        'regex': '',
        'includeAll': False,
        'multi': False,
        'options': [],
    }


def query_var(
    name: str, label: str, query: str, *, multi: bool = True, hide: int = 0, all_value: str = '.*'
) -> dict[str, Any]:
    return {
        'type': 'query',
        'name': name,
        'label': label,
        'datasource': PROM,
        'definition': query,
        'query': {'query': query, 'refId': f'PrometheusVariableQueryEditor-{name}', 'qryType': 1},
        'refresh': 2,
        'regex': '',
        'sort': 1,
        'includeAll': True,
        'allValue': all_value,
        'multi': multi,
        'current': {'selected': True, 'text': ['All'], 'value': ['$__all']},
        'hide': hide,
        'options': [],
    }


def textbox_var(name: str, label: str, default: str) -> dict[str, Any]:
    return {
        'type': 'textbox',
        'name': name,
        'label': label,
        'query': default,
        'current': {'text': default, 'value': default},
        'hide': 0,
        'options': [{'selected': True, 'text': default, 'value': default}],
    }


ENV_VAR = query_var('env', 'Environment', 'label_values(target_info, deployment_environment_name)')


def dashboard(
    uid: str,
    title: str,
    description: str,
    layout: Layout,
    variables: list[dict[str, Any]],
    *,
    time_from: str = 'now-6h',
) -> dict[str, Any]:
    return {
        'uid': uid,
        'title': title,
        'description': description,
        'tags': [TAG, 'igni'],
        'editable': True,
        'graphTooltip': 1,
        'refresh': '1m',
        'schemaVersion': SCHEMA_VERSION,
        'version': 1,
        'time': {'from': time_from, 'to': 'now'},
        'timepicker': {},
        'timezone': 'browser',
        'fiscalYearStartMonth': 0,
        'liveNow': False,
        'weekStart': '',
        'annotations': {
            'list': [
                {
                    'builtIn': 1,
                    'datasource': {'type': 'grafana', 'uid': '-- Grafana --'},
                    'enable': True,
                    'hide': True,
                    'iconColor': 'rgba(0, 211, 255, 1)',
                    'name': 'Annotations & Alerts',
                    'type': 'dashboard',
                }
            ]
        },
        'links': [
            {
                'type': 'dashboards',
                'tags': [TAG],
                'asDropdown': False,
                'includeVars': True,
                'keepTime': True,
                'title': 'igni',
                'icon': 'external link',
                'targetBlank': False,
                'tooltip': '',
                'url': '',
            }
        ],
        'templating': {'list': variables},
        'panels': layout.panels,
    }


def _metrics_vars(*extra: dict[str, Any]) -> list[dict[str, Any]]:
    return [datasource_var('datasource', 'Metrics', 'prometheus'), ENV_VAR, *extra]


# ── Shared query fragments ─────────────────────────────────────────────────

SERVER = f'job=~".*igni-server", {ENV}'
RATE = '$__rate_interval'

MODEL_FILTER = (
    f'{SERVER}, igni_org_id=~"$org", gen_ai_request_model=~"$model", igni_connection_id=~"$connection", '
    'igni_producer_kind=~"$kind"'
)
UPSTREAM_FILTER = f'{SERVER}, gen_ai_request_model=~"$model", igni_connection_id=~"$connection"'


#: How many rows a list panel shows; its height (`LIST_H`) fits that many names above their bars.
TOP = 8
LIST_H = 11


def _named(expr: str, key: str, name: str, info: str, selector: str) -> str:
    """``expr`` with each series' ``name`` label joined from ``info`` on ``key``; the id stands in where none is.

    One name per id (`topk by`), so a rename seen twice in the lookback or several replicas reporting the
    same organisation never makes the join many-to-many; a series whose id has no info series yet keeps
    its row, with the id copied into the name label.
    """
    names = f'topk by ({key}) (1, max by ({key}, {name}) ({info}{{{selector}}}))'
    return (
        f'({expr}) * on ({key}) group_left ({name}) {names} '
        f'or (label_replace({expr}, "{name}", "$1", "{key}", "(.+)") unless on ({key}) {names})'
    )


def org_named(expr: str) -> str:
    """``expr``, grouped by `igni_org_id`, with each organisation's name as `igni_org_name`."""
    return _named(expr, 'igni_org_id', 'igni_org_name', 'igni_org_info', SERVER)


def connection_named(expr: str) -> str:
    """``expr``, grouped by `igni_connection_id`, with each connection's portal name as `igni_connection_name`."""
    return _named(expr, 'igni_connection_id', 'igni_connection_name', 'igni_connection_info', SERVER)


def named_var(name: str, label: str, key: str, name_label: str, named: str) -> dict[str, Any]:
    """A selector listing names and filtering by id: ``named`` is a query whose series carry both labels."""
    variable = query_var(name, label, f'query_result({named})')
    variable['regex'] = f'/{key}="(?<value>[^"]*)".*{name_label}="(?<text>[^"]*)"/'
    return variable


def p(q: float, metric: str, selector: str, by: str = '') -> str:
    group = f'le, {by}' if by else 'le'
    return f'histogram_quantile({q}, sum by ({group}) (rate({metric}_bucket{{{selector}}}[{RATE}])))'


def ratio(numerator: str, denominator: str) -> str:
    """A share that reads 0, not "no data", while the denominator has traffic and the numerator none."""
    return f'(({numerator}) or (0 * ({denominator}))) / ({denominator})'


_UP_DOWN = [
    {
        'type': 'value',
        'options': {
            '0': {'text': 'down', 'color': 'red', 'index': 0},
            '1': {'text': 'up', 'color': 'green', 'index': 1},
        },
    }
]


# ── Overview ───────────────────────────────────────────────────────────────


def overview() -> dict[str, Any]:
    g = Layout()
    g.row('Is every component reporting?')
    g.add(
        stat(
            'Dependencies',
            'Whether each igni server replica reached Postgres and Redis at its last readiness check '
            '(the same check `/ready` answers). The lowest value across replicas: one replica that '
            'cannot reach its database shows here as down, and is being drained by your orchestrator.',
            [(f'min by (igni_dependency_name) (igni_dependency_up_ratio{{{SERVER}}})', '{{igni_dependency_name}}')],
            mappings=_UP_DOWN,
            thresholds=[(None, 'red'), (1, 'green')],
            graph=False,
            no_value='not reporting',
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            'Audit lost 24h',
            'Privileged actions that happened with no audit record. The recorder fails open on purpose, '
            'so this is the only thing that notices; anything above zero needs the lost events copied '
            'out of the application log (`AUDIT WRITE FAILED`) before retention removes them.',
            [(f'sum(increase(igni_audit_write_failures_total{{{SERVER}}}[24h])) or vector(0)', 'lost')],
            thresholds=[(None, 'green'), (1, 'red')],
            graph=False,
            decimals=0,
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            '5xx share',
            'The share of igni server responses that were 5xx over the last five minutes. A 5xx is '
            'always igni server failing, never a client mistake; the routes are below and the '
            'tracebacks are in the logs and the traces.',
            [
                (
                    ratio(
                        f'sum(rate(http_server_request_duration_seconds_count{{{SERVER}, http_response_status_code=~"5.."}}[5m])) or vector(0)',
                        f'sum(rate(http_server_request_duration_seconds_count{{{SERVER}}}[5m]))',
                    ),
                    '5xx',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.01, 'orange'), (0.05, 'red')],
            decimals=2,
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            'Requests/min',
            'Model requests that ended through igni server in the last five minutes, across every '
            'organisation, model and connection. Flat at zero during working hours means nobody can '
            'reach a model: look at the upstream errors on the Models & cost dashboard.',
            [(f'sum(rate(igni_model_requests_total{{{SERVER}}}[5m])) * 60', 'requests/min')],
            decimals=1,
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            'Tokens/min',
            'Tokens billed through igni server in the last five minutes, input and output, across every '
            'organisation and model. The Models & cost dashboard splits them and prices them.',
            [(f'sum(rate(igni_model_tokens_total{{{SERVER}}}[5m])) * 60', 'tokens/min')],
            decimals=0,
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            'Model errors',
            'The share of calls to model connections (providers, inference nodes) that answered with '
            'an error status or failed without one, over the last five minutes. 429s are rate limits '
            'at the provider; the Models & cost dashboard splits them by connection.',
            [
                (
                    ratio(
                        f'sum(rate(igni_upstream_request_duration_seconds_count{{{SERVER}, http_response_status_code!~"2.."}}[5m])) or vector(0)',
                        f'sum(rate(igni_upstream_request_duration_seconds_count{{{SERVER}}}[5m]))',
                    ),
                    'errors',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.02, 'orange'), (0.1, 'red')],
            decimals=1,
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            'VMs awake',
            "VMs awake (`working`, `idle`, `waking`, `running`) in the Fleet gateway's newest snapshot to "
            'igni server, the maximum across igni server replicas (only the replica that received the '
            'snapshot reports it). Paused VMs are asleep and not counted. Empty without Cloud mode.',
            [
                (
                    f'sum(max by (igni_org_id, igni_producer_kind, igni_vm_state) (igni_cloud_vms{{{SERVER}, igni_vm_state!~"paused|suspending"}}))',
                    'awake',
                )
            ],
            decimals=0,
            no_value='no Fleet',
        ),
        w=6,
        h=4,
    )
    g.add(
        stat(
            'Laya p95',
            'How long the 95th-percentile approval check (`predict`) or extension decision (`decide`) '
            'took, as igni server relayed it to the decision model. Approvals wait on this in Bypass '
            'mode, so seconds here are seconds a person waits.',
            [(p(0.95, 'igni_decisions_relay_duration_seconds', SERVER), 'p95')],
            unit='s',
            thresholds=[(None, 'green'), (2, 'orange'), (5, 'red')],
            decimals=2,
            no_value='no decisions',
        ),
        w=6,
        h=4,
    )

    g.row('Traffic and errors, every component')
    g.add(
        table(
            'Components reporting',
            'One row per igni component that sent telemetry in the last ten minutes, by its service '
            '(`job` is `<service.namespace>/<service.name>`) and version. A component missing here is '
            'down, or not pointed at the collector (`OTEL_EXPORTER_OTLP_ENDPOINT`). Instances counts '
            'replicas, igni processes or Fleet nodes; more than one version per component means a '
            'rollout is in progress or stuck.',
            [(f'count by (job, service_version) (target_info{{{ENV}}})', '')],
            columns={'job': 'Component', 'service_version': 'Version', 'Value': 'Instances'},
            sort_by='job',
            widths={'service_version': 72, 'Value': 82},
            filterable=False,
        ),
        w=8,
        h=9,
    )
    g.add(
        timeseries(
            'Requests by component',
            "Server spans per second for each component, from the collector's span metrics: igni "
            "server's HTTP requests, the decision model's calls, igni's RPCs from the app, the Fleet "
            'gateway and node agents, and every extension. One line per `service.name`.',
            [
                (
                    f'sum by (service_name) (rate(traces_span_metrics_calls_total{{span_kind="SPAN_KIND_SERVER", {ENV}}}[{RATE}]))',
                    '{{service_name}}',
                )
            ],
            unit='reqps',
        ),
        w=8,
        h=9,
    )
    g.add(
        timeseries(
            'Error share by component',
            "The share of each component's server spans that ended in error. A step up in one line, "
            'with the others flat, says which component to open; the Trace explorer lists its failing '
            'traces.',
            [
                (
                    ratio(
                        f'sum by (service_name) (rate(traces_span_metrics_calls_total{{span_kind="SPAN_KIND_SERVER", status_code="STATUS_CODE_ERROR", {ENV}}}[{RATE}]))',
                        f'sum by (service_name) (rate(traces_span_metrics_calls_total{{span_kind="SPAN_KIND_SERVER", {ENV}}}[{RATE}]))',
                    ),
                    '{{service_name}}',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.05, 'red')],
        ),
        w=8,
        h=9,
    )
    g.add(
        timeseries(
            'igni server latency',
            'Time to serve a request, across every route, at the median, 95th and 99th percentile. '
            'Model requests stream for minutes, which is why the buckets run to 120 s; the per-route '
            'picture is the next panel. A point with a dot is an exemplar: click it for the trace.',
            [
                (p(0.5, 'http_server_request_duration_seconds', SERVER), 'p50'),
                (p(0.95, 'http_server_request_duration_seconds', SERVER), 'p95'),
                (p(0.99, 'http_server_request_duration_seconds', SERVER), 'p99'),
            ],
            unit='s',
            exemplar=True,
        )
    )
    g.add(
        timeseries(
            'igni server 5xx by route',
            '5xx responses per minute by route template (never a raw path, so no identifier is a '
            "label). The failing request's identifiers and traceback are in its trace and its log "
            'lines; the Trace explorer filters to errors.',
            [
                (
                    f'sum by (http_route) (rate(igni_http_server_errors_total{{{SERVER}}}[{RATE}])) * 60',
                    '{{http_route}}',
                )
            ],
            unit='short',
        )
    )

    g.row('Who is using it')
    g.add(
        bargauge(
            'Busiest organisations (model requests)',
            'Model requests per organisation over the selected time range, the busiest eight, by the '
            "organisation's name in the portal (`igni_org_info`); one igni server has not named yet "
            'shows by its id.',
            [
                (
                    org_named(
                        f'topk({TOP}, sum by (igni_org_id) (increase(igni_model_requests_total{{{SERVER}}}[$__range])))'
                    ),
                    '{{igni_org_name}}',
                )
            ],
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        bargauge(
            'Busiest models (tokens)',
            'Tokens billed per model over the selected time range, input and output together, the busiest '
            'eight. The Models & cost dashboard splits them by type, organisation and connection.',
            [
                (
                    f'topk({TOP}, sum by (gen_ai_request_model) (increase(igni_model_tokens_total{{{SERVER}}}[$__range])))',
                    '{{gen_ai_request_model}}',
                )
            ],
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Cloud workspaces by state',
            "VMs by state from the Fleet gateway's newest snapshot, as igni server reports them: awake "
            '(`working`, `idle`, `waking`, `running`) or asleep in memory (`paused`). VMs suspended to '
            'disk are not in the snapshot; the Cloud workspaces & Fleet dashboard counts them per node.',
            [
                (
                    f'sum by (igni_vm_state) (max by (igni_org_id, igni_producer_kind, igni_vm_state) (igni_cloud_vms{{{SERVER}}}))',
                    '{{igni_vm_state}}',
                )
            ],
            stack=True,
        ),
        w=8,
        h=LIST_H,
    )
    g.add(
        log_volume(
            'Log lines by component and level',
            'Every log record the components exported, per component and level, from Loki. A burst of '
            'errors from one component, at the time an error rate above moved, is the place to start '
            'reading; the panel below lists them.',
            'sum by (service_name, detected_level) (count_over_time({service_name=~".+"} [$__auto]))',
            '{{service_name}} {{detected_level}}',
        ),
        w=8,
    )
    g.add(
        logs(
            'Recent errors',
            'The newest error and critical log lines from every component. Messages are redacted at '
            'the source (credentials, tokens, URLs cut to their host). Open a line for its trace '
            '(when the datasource has the trace-id link observability/grafana/provisioning sets up).',
            '{service_name=~".+"} | detected_level=~"(?i)error|critical|fatal"',
        ),
        w=8,
    )
    variables = _metrics_vars() + [datasource_var('logs', 'Logs', 'loki')]
    return dashboard(
        'igni-otel-overview',
        'igni · Overview',
        'Health of every igni component, error rates, request volume, cloud workspaces and the busiest '
        'organisations and models, from the OpenTelemetry the components send to your collector.',
        g,
        variables,
    )


# ── Models & cost ──────────────────────────────────────────────────────────


def models() -> dict[str, Any]:
    g = Layout()
    g.row('Volume')
    g.add(
        timeseries(
            'Model requests by model',
            'Model requests that ended, per second, by the model asked for, as igni server billed them. '
            'Filtered by the organisation, model, connection and kind (person, app, space) above.',
            [
                (
                    f'sum by (gen_ai_request_model) (rate(igni_model_requests_total{{{MODEL_FILTER}}}[{RATE}]))',
                    '{{gen_ai_request_model}}',
                )
            ],
            unit='reqps',
        )
    )
    g.add(
        timeseries(
            'Tokens by type',
            'Tokens per second as the provider billed them: input (the prompt, including tokens read '
            "from the provider's cache) and output. Output tokens usually cost several times more.",
            [
                (
                    f'sum by (gen_ai_token_type) (rate(igni_model_tokens_total{{{MODEL_FILTER}}}[{RATE}]))',
                    '{{gen_ai_token_type}}',
                )
            ],
            unit='short',
            stack=True,
        )
    )
    g.add(
        bargauge(
            'Tokens by organisation',
            'Tokens billed per organisation over the selected range, input and output together, the '
            "busiest eight by name. The portal's usage view has the same numbers per person; metrics "
            'carry no person.',
            [
                (
                    org_named(
                        f'topk({TOP}, sum by (igni_org_id) (increase(igni_model_tokens_total{{{MODEL_FILTER}}}[$__range])))'
                    ),
                    '{{igni_org_name}}',
                )
            ],
        ),
        w=8,
        h=LIST_H,
    )
    g.add(
        bargauge(
            'Tokens by connection',
            'Tokens billed per model connection over the selected range, the busiest eight: the provider '
            'accounts, cloud endpoints and inference nodes the traffic went through, by the name an '
            'organisation gave the connection in the portal (`igni_connection_info`), else its id. '
            "`organization` scope connections are an organisation's own; `shared` ones are the operator's.",
            [
                (
                    connection_named(
                        f'topk({TOP}, sum by (igni_connection_id, igni_connection_kind) (increase(igni_model_tokens_total{{{MODEL_FILTER}}}[$__range])))'
                    ),
                    '{{igni_connection_name}} ({{igni_connection_kind}})',
                )
            ],
        ),
        w=8,
        h=LIST_H,
    )
    g.add(
        bargauge(
            'Requests by who asked',
            'Model requests over the selected range by the kind of producer: a person in igni, an app, '
            'or a space. A person is a kind here, never an id.',
            [
                (
                    f'sum by (igni_producer_kind) (increase(igni_model_requests_total{{{MODEL_FILTER}}}[$__range]))',
                    '{{igni_producer_kind}}',
                )
            ],
        ),
        w=8,
        h=LIST_H,
    )

    g.row('Prompt cache and estimated spend')
    g.add(
        stat(
            'Prompt tokens served from cache',
            'The share of input tokens the provider read from its prompt cache over the selected range. '
            'Cache reads are billed at a fraction of the input price, so a falling share is a rising '
            'bill for the same work.',
            [
                (
                    ratio(
                        f'sum(increase(igni_model_cache_tokens_total{{{MODEL_FILTER}, igni_cache_operation="read"}}[$__range])) or vector(0)',
                        f'sum(increase(igni_model_tokens_total{{{MODEL_FILTER}, gen_ai_token_type="input"}}[$__range]))',
                    ),
                    'cache read share',
                )
            ],
            unit='percentunit',
            decimals=1,
        ),
        w=6,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Cache read share by model',
            "The share of each model's input tokens read from the provider's prompt cache. Models or "
            'connections that do not cache show as zero; a drop on one model after a release is worth '
            'a look at what changed in the prompt.',
            [
                (
                    ratio(
                        f'sum by (gen_ai_request_model) (rate(igni_model_cache_tokens_total{{{MODEL_FILTER}, igni_cache_operation="read"}}[{RATE}]))',
                        f'sum by (gen_ai_request_model) (rate(igni_model_tokens_total{{{MODEL_FILTER}, gen_ai_token_type="input"}}[{RATE}]))',
                    ),
                    '{{gen_ai_request_model}}',
                )
            ],
            unit='percentunit',
        ),
        w=18,
        h=LIST_H,
    )
    g.add(
        bargauge(
            'Estimated spend by model',
            'Tokens over the selected range times your prices, per model. igni does not know your '
            'prices: define them as `igni_model_price_per_million_tokens` recording rules '
            '(observability/prometheus/model-prices.example.yaml). Input tokens are priced at the input '
            'price, cache reads included, so this is an upper bound where the provider discounts them.',
            [
                (
                    f'topk({TOP}, sum by (gen_ai_request_model) (sum by (gen_ai_request_model, gen_ai_token_type) '
                    f'(increase(igni_model_tokens_total{{{MODEL_FILTER}}}[$__range])) * on (gen_ai_request_model, gen_ai_token_type) '
                    'group_left (currency) max by (gen_ai_request_model, gen_ai_token_type, currency) '
                    '(igni_model_price_per_million_tokens)) / 1e6)',
                    '{{gen_ai_request_model}}',
                )
            ],
            unit='currencyUSD',
        ),
        w=24,
        h=LIST_H,
    )

    g.row('Latency')
    g.add(
        timeseries(
            'Time to last token by model (p50, p95)',
            'From the request reaching igni server to its last token: what a person waits for a whole '
            'answer, queueing included. Long answers are long, so compare a model with itself over '
            'time rather than models with each other.',
            [
                (
                    p(0.5, 'igni_model_request_duration_seconds', MODEL_FILTER, 'gen_ai_request_model'),
                    'p50 {{gen_ai_request_model}}',
                ),
                (
                    p(0.95, 'igni_model_request_duration_seconds', MODEL_FILTER, 'gen_ai_request_model'),
                    'p95 {{gen_ai_request_model}}',
                ),
            ],
            unit='s',
            exemplar=True,
        )
    )
    g.add(
        timeseries(
            'Connection answer time by connection (p95)',
            'Time until a model connection answered with a status (the first byte of a stream), or '
            "failed. This is the provider's or node's own latency, without igni server's queue; "
            'rising here and not in the queue says the provider is slow.',
            [
                (
                    connection_named(
                        p(0.95, 'igni_upstream_request_duration_seconds', UPSTREAM_FILTER, 'igni_connection_id')
                    ),
                    '{{igni_connection_name}}',
                )
            ],
            unit='s',
            exemplar=True,
        )
    )
    g.add(
        timeseries(
            'Waiting for a slot (p95) and queue depth',
            'How long model requests waited for a free slot on a connection, by organisation, and how '
            'many are waiting now. Waiting with idle connections means `max_concurrent` is too low; '
            'waiting with busy ones means more capacity is needed.',
            [
                (
                    org_named(p(0.95, 'igni_chat_queue_wait_seconds', f'{SERVER}, igni_org_id=~"$org"', 'igni_org_id')),
                    'wait p95 {{igni_org_name}}',
                ),
                (
                    org_named(f'max by (igni_org_id) (igni_chat_queue_depth{{{SERVER}, igni_org_id=~"$org"}})'),
                    'waiting {{igni_org_name}}',
                ),
            ],
            unit='short',
            overrides=[
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'A'},
                    'properties': [{'id': 'unit', 'value': 's'}],
                },
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'B'},
                    'properties': [
                        {'id': 'custom.axisPlacement', 'value': 'right'},
                        {'id': 'custom.drawStyle', 'value': 'bars'},
                    ],
                },
            ],
        )
    )
    g.add(
        timeseries(
            'Slots given, by connection scope',
            "Model requests given a slot per second, by the serving connection's scope. An "
            "organisation's own capacity (`organization`) running dry shows as its traffic moving to "
            "the operator's `shared` backends.",
            [
                (
                    f'sum by (igni_connection_scope) (rate(igni_chat_leases_total{{{SERVER}}}[{RATE}]))',
                    '{{igni_connection_scope}}',
                )
            ],
            unit='reqps',
            stack=True,
        )
    )

    g.row('Connection errors and rate limits')
    g.add(
        timeseries(
            '429s per minute by connection',
            'Rate-limit answers from each model connection. A provider that answers 429 is refusing '
            "traffic: requests fail or move to another connection. Sustained 429s mean the account's "
            'quota is too small for the traffic, or one organisation is using all of it.',
            [
                (
                    connection_named(
                        f'sum by (igni_connection_id) (rate(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}, http_response_status_code="429"}}[{RATE}])) * 60'
                    ),
                    '{{igni_connection_name}}',
                )
            ],
            unit='short',
        )
    )
    g.add(
        timeseries(
            'Other errors per minute by connection and status',
            'Error answers other than 429 (4xx: a request the provider refused; 5xx: the provider '
            "failing), and calls that got no status at all (`error.type` is the failure's class: a "
            'timeout, a refused connection). The trace of each is in the Trace explorer.',
            [
                (
                    connection_named(
                        f'sum by (igni_connection_id, http_response_status_code) (rate(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}, http_response_status_code=~"[45]..", http_response_status_code!="429"}}[{RATE}])) * 60'
                    ),
                    '{{igni_connection_name}} {{http_response_status_code}}',
                ),
                (
                    connection_named(
                        f'sum by (igni_connection_id, error_type) (rate(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}, http_response_status_code="", error_type!=""}}[{RATE}])) * 60'
                    ),
                    '{{igni_connection_name}} {{error_type}}',
                ),
            ],
            unit='short',
        )
    )
    g.add(
        table(
            'Connections over the selected range',
            'Every model connection that answered in the selected range: calls, the share that were '
            '429s and other errors, and its p95 answer time. Sort by a column to find the connection '
            'to look at.',
            [
                (
                    connection_named(
                        f'sum by (igni_connection_id, igni_connection_kind, igni_connection_scope) (increase(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}}}[$__range]))'
                    ),
                    '',
                ),
                (
                    connection_named(
                        ratio(
                            f'sum by (igni_connection_id, igni_connection_kind, igni_connection_scope) (increase(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}, http_response_status_code="429"}}[$__range]))',
                            f'sum by (igni_connection_id, igni_connection_kind, igni_connection_scope) (increase(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}}}[$__range]))',
                        )
                    ),
                    '',
                ),
                (
                    connection_named(
                        ratio(
                            f'sum by (igni_connection_id, igni_connection_kind, igni_connection_scope) (increase(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}, http_response_status_code!~"2..|429"}}[$__range]))',
                            f'sum by (igni_connection_id, igni_connection_kind, igni_connection_scope) (increase(igni_upstream_request_duration_seconds_count{{{UPSTREAM_FILTER}}}[$__range]))',
                        )
                    ),
                    '',
                ),
                (
                    connection_named(
                        f'histogram_quantile(0.95, sum by (le, igni_connection_id, igni_connection_kind, igni_connection_scope) (increase(igni_upstream_request_duration_seconds_bucket{{{UPSTREAM_FILTER}}}[$__range])))'
                    ),
                    '',
                ),
            ],
            columns={
                'igni_connection_name': 'Connection',
                'igni_connection_kind': 'Kind',
                'igni_connection_scope': 'Scope',
                'Value #A': 'Calls',
                'Value #B': '429 share',
                'Value #C': 'Other errors',
                'Value #D': 'p95 answer',
            },
            units={'Value #A': 'short', 'Value #B': 'percentunit', 'Value #C': 'percentunit', 'Value #D': 's'},
            thresholds={
                'Value #B': [(None, 'transparent'), (0.01, 'orange'), (0.05, 'red')],
                'Value #C': [(None, 'transparent'), (0.01, 'orange'), (0.05, 'red')],
            },
            sort_by='Value #A',
        ),
        w=24,
        h=10,
    )

    g.row('Budgets')
    g.add(
        bargauge(
            'Budget use in the current window',
            "Each usage budget's use in its current day or month, as a share of its limit, as of the "
            'last request checked against it (1 is spent: requests are refused). Per organisation, '
            'model, period and limit kind (tokens or requests).',
            [
                (
                    org_named(
                        f'topk({TOP}, max by (igni_org_id, gen_ai_request_model, igni_budget_period, igni_budget_limit) (igni_budget_utilization_ratio{{{SERVER}, igni_org_id=~"$org", gen_ai_request_model=~"$model"}}))'
                    ),
                    '{{igni_org_name}} · {{gen_ai_request_model}} · {{igni_budget_limit}} per {{igni_budget_period}}',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.8, 'orange'), (0.95, 'red')],
            maximum=1,
        ),
        w=24,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Requests refused by a spent budget',
            'Requests per minute that igni server refused because a budget was spent, by organisation '
            'and model. Each is a person or app that got an error instead of an answer; raise the '
            'budget in the portal or wait for the window to roll over.',
            [
                (
                    org_named(
                        f'sum by (igni_org_id, gen_ai_request_model) (rate(igni_budget_refusals_total{{{SERVER}, igni_org_id=~"$org", gen_ai_request_model=~"$model"}}[{RATE}])) * 60'
                    ),
                    '{{igni_org_name}} · {{gen_ai_request_model}}',
                )
            ],
        ),
        w=24,
        h=LIST_H,
    )
    variables = _metrics_vars(
        named_var(
            'org',
            'Organisation',
            'igni_org_id',
            'igni_org_name',
            org_named(f'max by (igni_org_id) (last_over_time(igni_model_requests_total{{{SERVER}}}[$__range]))'),
        ),
        query_var(
            'model',
            'Model',
            f'label_values(igni_model_requests_total{{{SERVER}, igni_org_id=~"$org"}}, gen_ai_request_model)',
        ),
        named_var(
            'connection',
            'Connection',
            'igni_connection_id',
            'igni_connection_name',
            connection_named(
                f'max by (igni_connection_id) (last_over_time(igni_upstream_request_duration_seconds_count{{{SERVER}}}[$__range]))'
            ),
        ),
        query_var('kind', 'Asked by', f'label_values(igni_model_requests_total{{{SERVER}}}, igni_producer_kind)'),
    )
    return dashboard(
        'igni-otel-models',
        'igni · Models & cost',
        'Model traffic through igni server: requests, tokens, the prompt cache, estimated spend, latency, '
        'connection errors and 429s, and usage budgets, by organisation, model and connection.',
        g,
        variables,
    )


# ── Agents & tools ─────────────────────────────────────────────────────────

IGNI = f'job=~".*/igni", instance=~"$instance", {ENV}'
DECISIONS = f'job=~".*igni-decisions", {ENV}'


def _cache_read_share() -> str:
    """Each model's share of its prompt read from the cache, in the provider's own way of counting input.

    A model with a `cache_write` series counts input apart from the cache (Anthropic); the left side of the
    `or` only matches those. Every other model's input already holds its cache reads.
    """

    def tokens(direction: str) -> str:
        return f'sum by (llm_model_name) (rate(igni_llm_tokens_total{{{IGNI}, igni_token_direction="{direction}"}}[{RATE}]))'

    read = f'({tokens("cache_read")} or (0 * {tokens("input")}))'
    return f'({read} / ({tokens("input")} + {read} + {tokens("cache_write")})) or ({read} / {tokens("input")})'


def agents() -> dict[str, Any]:
    g = Layout()
    run_filter = f'{IGNI}, agent_name=~"$agent"'
    tool_filter = f'{IGNI}, tool_name=~"$tool"'
    g.row('Agent runs')
    g.add(
        timeseries(
            'Runs per minute by outcome',
            "Agent and team runs that ended, per minute, across every igni (each person's machine or "
            'cloud workspace reports as its own instance). `error` is a run that raised; a run a person '
            'stopped is not an error.',
            [(f'sum by (igni_outcome) (rate(igni_agent_runs_total{{{run_filter}}}[{RATE}])) * 60', '{{igni_outcome}}')],
            stack=True,
            overrides=[_color('error', 'red'), _color('ok', 'green')],
        ),
        w=12,
    )
    g.add(
        timeseries(
            'Run duration by agent (p50, p95)',
            'How long a run took from start to its last step, by agent. Runs that call many tools are '
            'long by design; a p95 that grows without the work changing points at a slow model or tool.',
            [
                (p(0.5, 'igni_agent_run_duration_seconds', run_filter, 'agent_name'), 'p50 {{agent_name}}'),
                (p(0.95, 'igni_agent_run_duration_seconds', run_filter, 'agent_name'), 'p95 {{agent_name}}'),
            ],
            unit='s',
        ),
        w=12,
    )
    g.add(
        timeseries(
            'Tokens igni used, by model',
            'Tokens per second as igni counted them for its own model calls, by model and direction: '
            "`input`, `output`, and the prompt cache's `cache_read` and `cache_write`, each as the "
            'provider reported it. A Claude prompt is `input` + `cache_read` + `cache_write` (Anthropic '
            "counts the cache apart); an OpenAI-compatible or Gemini model's `input` already holds its "
            '`cache_read` and it reports no writes, so the lines are not stacked. This includes models '
            "igni reaches without igni server (a local model, a person's own key); the Models & cost "
            "dashboard is igni server's billed view.",
            [
                (
                    f'sum by (llm_model_name, igni_token_direction) (rate(igni_llm_tokens_total{{{IGNI}}}[{RATE}]))',
                    '{{llm_model_name}} {{igni_token_direction}}',
                )
            ],
            legend_calcs=(),
        ),
        w=24,
        h=LIST_H,
    )
    g.add(
        timeseries(
            "igni's prompt-cache read share by model",
            "The share of each model's prompt that igni read from the provider's cache. A model that "
            'reports `cache_write` (Claude) counts its input apart from the cache, so its share is '
            '`cache_read` / (`input` + `cache_read` + `cache_write`); a model that reports no writes '
            '(OpenAI-compatible, Gemini) counts its cache reads inside its input, so its share is '
            '`cache_read` / `input`. Which kind a model is comes from whether it has a `cache_write` '
            "series (from an igni's first cache write until that igni stops): a Claude model on igni "
            'restarted since its last write counts the second way until it writes again. A model with no '
            'cache shows 0. igni server\'s own view, for the models it serves, is "Cache read share by '
            'model" on Models & cost.',
            [(_cache_read_share(), '{{llm_model_name}}')],
            unit='percentunit',
            legend_calcs=(),
        ),
        w=24,
        h=8,
    )

    g.row('Tool calls and permission decisions')
    g.add(
        timeseries(
            'Tool calls per minute by outcome',
            'Tool calls that ended: `ok`, `error` (the tool raised or reported failure) and `denied` (a '
            'permission decision refused it before it ran). Denials are policy working, not failures; '
            'a rise means a policy changed or an agent is trying something new.',
            [
                (
                    f'sum by (igni_outcome) (rate(igni_tool_calls_total{{{tool_filter}}}[{RATE}])) * 60',
                    '{{igni_outcome}}',
                )
            ],
            stack=True,
            overrides=[_color('error', 'red'), _color('denied', 'orange'), _color('ok', 'green')],
        )
    )
    g.add(
        timeseries(
            'Permission decisions',
            'Tool calls a permission decision was made on, per minute: `allow` and `deny`, from a '
            "person's approval, a policy rule, or Laya in Bypass mode. Calls that needed no decision "
            'are not counted here.',
            [
                (
                    f'sum by (igni_permission_decision) (rate(igni_tool_calls_total{{{tool_filter}, igni_permission_decision!=""}}[{RATE}])) * 60',
                    '{{igni_permission_decision}}',
                )
            ],
            stack=True,
            overrides=[_color('deny', 'orange'), _color('allow', 'green')],
        )
    )
    g.add(
        table(
            'Tools over the selected range',
            'Every tool called in the selected range: calls, the share that failed, and the share that '
            'was denied. A tool that fails often is worth a look at its traces (Trace explorer, filter '
            'by tool name); one denied often is a policy question.',
            [
                (f'sum by (tool_name) (increase(igni_tool_calls_total{{{tool_filter}}}[$__range]))', ''),
                (
                    ratio(
                        f'sum by (tool_name) (increase(igni_tool_calls_total{{{tool_filter}, igni_outcome="error"}}[$__range]))',
                        f'sum by (tool_name) (increase(igni_tool_calls_total{{{tool_filter}}}[$__range]))',
                    ),
                    '',
                ),
                (
                    ratio(
                        f'sum by (tool_name) (increase(igni_tool_calls_total{{{tool_filter}, igni_outcome="denied"}}[$__range]))',
                        f'sum by (tool_name) (increase(igni_tool_calls_total{{{tool_filter}}}[$__range]))',
                    ),
                    '',
                ),
            ],
            columns={'tool_name': 'Tool', 'Value #A': 'Calls', 'Value #B': 'Failed', 'Value #C': 'Denied'},
            units={'Value #A': 'short', 'Value #B': 'percentunit', 'Value #C': 'percentunit'},
            thresholds={'Value #B': [(None, 'transparent'), (0.05, 'orange'), (0.2, 'red')]},
            sort_by='Value #A',
        )
    )
    g.add(
        traces_table(
            'Recent denied tool calls',
            'The newest tool calls a permission decision refused, from the traces. Open one to see the '
            'run around it: which agent asked, what it did before, and the decision. Arguments are not '
            'recorded unless the organisation turned content capture on.',
            '{ span.igni.permission.decision = "deny" }',
        )
    )

    g.row('Laya, the decision model')
    g.add(
        timeseries(
            'Decision time by route (p50, p95)',
            "How long the decision model took per call: `predict` is the Bypass guard's approval check "
            "(a person or agent waits on it), `decide` an extension's question. Measured in the "
            'decisions service itself, queueing included.',
            [
                (
                    p(0.5, 'igni_decisions_duration_seconds', DECISIONS, 'igni_decisions_route'),
                    'p50 {{igni_decisions_route}}',
                ),
                (
                    p(0.95, 'igni_decisions_duration_seconds', DECISIONS, 'igni_decisions_route'),
                    'p95 {{igni_decisions_route}}',
                ),
            ],
            unit='s',
            exemplar=True,
        ),
        w=8,
    )
    g.add(
        timeseries(
            "Where a decision's time goes (p95)",
            'The 95th percentile of time spent queued behind other calls (approvals go first), in '
            'inference, and loading the model. Queue time growing says Laya needs more capacity; load '
            'time on every call says the model is being evicted between calls.',
            [
                (p(0.95, 'igni_decisions_queue_duration_seconds', DECISIONS), 'queued'),
                (p(0.95, 'igni_decisions_inference_duration_seconds', DECISIONS), 'inference'),
                (p(0.95, 'igni_decisions_model_load_duration_seconds', DECISIONS), 'model load'),
            ],
            unit='s',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Decisions per minute by outcome',
            'Calls by how they ended: `ok`, `unavailable` (no model loaded or it is starting), '
            '`unauthorized` (a caller without the service token), `invalid` (a malformed request), '
            '`error` (it raised). Anything but `ok` is an approval that fell back to asking a person.',
            [
                (
                    f'sum by (igni_decisions_outcome) (rate(igni_decisions_duration_seconds_count{{{DECISIONS}}}[{RATE}])) * 60',
                    '{{igni_decisions_outcome}}',
                )
            ],
            stack=True,
            overrides=[_color('ok', 'green'), _color('error', 'red'), _color('unavailable', 'orange')],
        ),
        w=8,
    )
    g.add(
        stat(
            'Model loaded',
            'Whether the decisions service has its model in memory. Not loaded is normal right after a '
            'start or a long idle; the first call then pays the load time.',
            [(f'max(igni_decisions_model_loaded_ratio{{{DECISIONS}}})', 'loaded')],
            mappings=[
                {
                    'type': 'value',
                    'options': {
                        '0': {'text': 'not loaded', 'color': 'orange', 'index': 0},
                        '1': {'text': 'loaded', 'color': 'green', 'index': 1},
                    },
                }
            ],
            thresholds=[(None, 'orange'), (1, 'green')],
            graph=False,
            no_value='not reporting',
        ),
        w=4,
        h=4,
    )
    g.add(
        stat(
            'Calls in flight',
            'Calls the decisions service is working on or holding in its queue right now, both routes.',
            [(f'sum(igni_decisions_active{{{DECISIONS}}})', 'in flight')],
            decimals=0,
        ),
        w=4,
        h=4,
    )
    g.add(
        timeseries(
            'Questions per second',
            'Questions the decision model answered per second, each counted once per context it was '
            'asked about. The work Laya does, as opposed to the calls it took.',
            [
                (
                    f'sum by (igni_decisions_route) (rate(igni_decisions_questions_total{{{DECISIONS}}}[{RATE}]))',
                    '{{igni_decisions_route}}',
                )
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Relayed by igni server (p95, non-200 per minute)',
            "The same calls from igni server's side, which relays them to the decision model: the p95 "
            'round trip, and answers other than 200 per minute by status. A gap between this and the '
            "decision time on the left is the network or igni server's own retries.",
            [
                (
                    p(0.95, 'igni_decisions_relay_duration_seconds', SERVER, 'igni_decisions_route'),
                    'p95 {{igni_decisions_route}}',
                ),
                (
                    f'sum by (igni_decisions_route, http_response_status_code) (rate(igni_decisions_relay_duration_seconds_count{{{SERVER}, http_response_status_code!="200"}}[{RATE}])) * 60',
                    '{{igni_decisions_route}} {{http_response_status_code}}/min',
                ),
            ],
            unit='s',
            overrides=[
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'B'},
                    'properties': [
                        {'id': 'unit', 'value': 'short'},
                        {'id': 'custom.axisPlacement', 'value': 'right'},
                        {'id': 'custom.drawStyle', 'value': 'bars'},
                    ],
                }
            ],
        ),
        w=8,
    )
    variables = _metrics_vars(
        query_var(
            'instance', 'igni instance', f'label_values(igni_agent_runs_total{{job=~".*/igni", {ENV}}}, instance)'
        ),
        query_var('agent', 'Agent', f'label_values(igni_agent_runs_total{{job=~".*/igni", {ENV}}}, agent_name)'),
        query_var('tool', 'Tool', f'label_values(igni_tool_calls_total{{job=~".*/igni", {ENV}}}, tool_name)'),
    ) + [datasource_var('traces', 'Traces', 'tempo')]
    return dashboard(
        'igni-otel-agents',
        'igni · Agents & tools',
        "What igni's agents do: runs and their duration, tool calls by outcome, permission decisions and "
        'denials, and Laya, the decision model, from both sides.',
        g,
        variables,
    )


def _color(name: str, color: str) -> dict[str, Any]:
    return {
        'matcher': {'id': 'byName', 'options': name},
        'properties': [{'id': 'color', 'value': {'mode': 'fixed', 'fixedColor': color}}],
    }


# ── Cloud workspaces & Fleet ───────────────────────────────────────────────

GATEWAY = f'job=~".*igni-gateway", {ENV}'
NODE = f'job=~".*igni-node-agent", igni_node_id=~"$node", {ENV}'
NODE_VM = f'{NODE}, igni_org_id=~"$org"'
CLOUD = f'{SERVER}, igni_org_id=~"$org"'
CLOUD_NODE = f'{SERVER}, igni_node_id=~"$node"'
WAKE_ERRORS = 'bad_request|not_found|conflict|fenced|insufficient_memory|stopping|internal'


def fleet() -> dict[str, Any]:
    g = Layout()
    g.row('Workspaces')
    g.add(
        timeseries(
            'VMs by state',
            'Cloud workspace VMs on the selected nodes by state, from each node agent: `running` costs '
            'memory and CPU, `paused` holds memory and resumes instantly, `suspended` is a snapshot on '
            "the node's disk, `offloaded` a snapshot in the object store.",
            [(f'sum by (igni_vm_state) (igni_node_vms{{{NODE}}})', '{{igni_vm_state}}')],
            stack=True,
            overrides=[
                _color('running', 'green'),
                _color('paused', 'yellow'),
                _color('suspended', 'blue'),
                _color('offloaded', 'purple'),
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Wakes per minute by how',
            'Wakes that left a VM running, by how the node did it: already `running`, `resumed` from '
            'memory, `restored_from_base` or a `cold_boot` (slowest). A shift towards cold boots means '
            'snapshots are being lost or evicted.',
            [(f'sum by (how) (rate(igni_gateway_wakes_total{{{GATEWAY}}}[{RATE}])) * 60', '{{how}}')],
            stack=True,
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Wake failures, refusals and busy replies',
            'Wakes that failed (no node could start the VM), were refused before a node was asked (by '
            'reason: licence, band, layer not ready, ...), or were answered busy (no room in time). '
            'Every one is a person whose workspace did not open.',
            [
                (
                    f'sum by (class) (rate(igni_gateway_wake_failures_total{{{GATEWAY}}}[{RATE}])) * 60',
                    'failed {{class}}',
                ),
                (f'sum by (why) (rate(igni_gateway_wakes_refused_total{{{GATEWAY}}}[{RATE}])) * 60', 'refused {{why}}'),
                (f'sum by (class) (rate(igni_gateway_busy_replies_total{{{GATEWAY}}}[{RATE}])) * 60', 'busy {{class}}'),
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Wake time by how (gateway, p50 and p95)',
            "A wake's total time at the gateway, from the request to a running VM, by how it was done. "
            'This is what a person waits for when their workspace opens.',
            [
                (
                    f'histogram_quantile(0.5, sum by (le, how) (rate(igni_gateway_wake_ms_bucket{{{GATEWAY}}}[{RATE}])))',
                    'p50 {{how}}',
                ),
                (
                    f'histogram_quantile(0.95, sum by (le, how) (rate(igni_gateway_wake_ms_bucket{{{GATEWAY}}}[{RATE}])))',
                    'p95 {{how}}',
                ),
            ],
            unit='ms',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Ensure-running on the node (p95) and node-side failures',
            "The node's own time to get a VM running, by how (p95), and node-side wake failures per "
            'minute by kind: `insufficient_memory` says the node is full, `fenced` that another '
            'placement holds the volume.',
            [
                (
                    f'histogram_quantile(0.95, sum by (le, igni_vm_how) (rate(igni_node_vm_wake_seconds_bucket{{{NODE}, igni_vm_how!~"{WAKE_ERRORS}"}}[{RATE}])))',
                    'p95 {{igni_vm_how}}',
                ),
                (
                    f'sum by (igni_vm_how) (rate(igni_node_vm_wake_seconds_count{{{NODE}, igni_vm_how=~"{WAKE_ERRORS}"}}[{RATE}])) * 60',
                    'failed {{igni_vm_how}}/min',
                ),
            ],
            unit='s',
            overrides=[
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'B'},
                    'properties': [
                        {'id': 'unit', 'value': 'short'},
                        {'id': 'custom.axisPlacement', 'value': 'right'},
                        {'id': 'custom.drawStyle', 'value': 'bars'},
                        {'id': 'color', 'value': {'mode': 'fixed', 'fixedColor': 'red'}},
                    ],
                }
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Time to first answer and open connections',
            "The p95 time from a client connecting to igni's first answer through the gateway, and "
            'the client connections open on the gateway now.',
            [
                (
                    f'histogram_quantile(0.95, sum by (le) (rate(igni_gateway_connect_ms_bucket{{{GATEWAY}}}[{RATE}])))',
                    'connect p95',
                ),
                (f'sum(igni_gateway_connections{{{GATEWAY}}})', 'open connections'),
            ],
            unit='ms',
            overrides=[
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'B'},
                    'properties': [{'id': 'unit', 'value': 'short'}, {'id': 'custom.axisPlacement', 'value': 'right'}],
                }
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Suspend time (p95) and snapshot size (p50, p95)',
            'How long suspending a VM took, by reason (`idle`, `api`, `shutdown`), and how big its '
            'snapshot record was. Snapshots growing over weeks are workspaces accumulating memory; '
            'they cost node disk and object-store space.',
            [
                (
                    f'histogram_quantile(0.95, sum by (le, igni_vm_reason) (rate(igni_node_vm_suspend_seconds_bucket{{{NODE}}}[{RATE}])))',
                    'suspend p95 {{igni_vm_reason}}',
                ),
                (
                    f'histogram_quantile(0.5, sum by (le) (rate(igni_node_snapshot_record_bytes_bucket{{{NODE}}}[{RATE}])))',
                    'snapshot p50',
                ),
                (
                    f'histogram_quantile(0.95, sum by (le) (rate(igni_node_snapshot_record_bytes_bucket{{{NODE}}}[{RATE}])))',
                    'snapshot p95',
                ),
            ],
            unit='s',
            overrides=[
                {
                    'matcher': {'id': 'byRegexp', 'options': 'snapshot.*'},
                    'properties': [{'id': 'unit', 'value': 'bytes'}, {'id': 'custom.axisPlacement', 'value': 'right'}],
                }
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Layer builds',
            'Layer builds (the packages a group adds to its workspaces) by outcome, per hour, and the '
            "p95 build time. A failed layer keeps its group's workspaces from waking until it is fixed "
            'in the portal.',
            [
                (
                    f'sum by (igni_layer_outcome) (rate(igni_node_layer_build_seconds_count{{{NODE}}}[{RATE}])) * 3600',
                    '{{igni_layer_outcome}} /h',
                ),
                (
                    f'histogram_quantile(0.95, sum by (le) (rate(igni_node_layer_build_seconds_bucket{{{NODE}}}[1h])))',
                    'build p95',
                ),
            ],
            overrides=[
                _color('failed /h', 'red'),
                {
                    'matcher': {'id': 'byName', 'options': 'build p95'},
                    'properties': [{'id': 'unit', 'value': 's'}, {'id': 'custom.axisPlacement', 'value': 'right'}],
                },
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Workspaces per organisation',
            "VMs per organisation and state from the Fleet gateway's snapshot as igni server reports "
            "it, the maximum across igni server replicas. The portal's Cloud page shows the same.",
            [
                (
                    org_named(
                        f'sum by (igni_org_id, igni_vm_state) (max by (igni_org_id, igni_producer_kind, igni_vm_state) (igni_cloud_vms{{{SERVER}, igni_org_id=~"$org"}}))'
                    ),
                    '{{igni_org_name}} {{igni_vm_state}}',
                )
            ],
            stack=True,
        ),
        w=8,
    )
    g.add(
        timeseries(
            'VMs killed per hour by reason',
            'VMs a node lost without a suspend, as the nodes reported them to the gateway (Fleet 0.1.16 and '
            "later), by reason: `oom` (the kernel's OOM killer took the node agent or the VM, or the VM met "
            'its own limit), `node_restart`, `agent_stop`, `agent_restart`, `firecracker_exit`. Each is a '
            'workspace that lost its running processes unless it was paused since its last snapshot; its '
            'files are kept. `report refused` are events igni server dropped, `report failed` attempts to '
            'hand one over that will be retried.',
            [
                (f'sum by (reason) (rate(igni_gateway_vms_killed_total{{{GATEWAY}}}[{RATE}])) * 3600', '{{reason}}'),
                (
                    f'sum by (outcome) (rate(igni_gateway_vm_event_reports_total{{{GATEWAY}, outcome!="taken"}}[{RATE}])) * 3600',
                    'report {{outcome}}',
                ),
            ],
            overrides=[_color('oom', 'red')],
        ),
        w=12,
    )
    g.add(
        timeseries(
            'Connection re-authentications per hour',
            'Open client connections that sent a fresh token before theirs ran out (Fleet 0.1.16 and later), '
            "by result: `renewed` moves the close to the new token's end, `refused` keeps the deadline the "
            'connection had, `halted` closed it (its producer may no longer run). "token expired" are '
            "connections closed at their token's end.",
            [
                (f'sum by (result) (rate(igni_gateway_reauths_total{{{GATEWAY}}}[{RATE}])) * 3600', '{{result}}'),
                (f'sum(rate(igni_gateway_token_expired_total{{{GATEWAY}}}[{RATE}])) * 3600', 'token expired'),
            ],
            overrides=[_color('renewed', 'green'), _color('halted', 'red')],
        ),
        w=12,
    )

    g.row('Nodes')
    g.add(
        table(
            'Node states',
            'Each node as the gateway sees it: `active` takes new VMs, `suspect` missed a health check, '
            '`draining` is moving VMs off, `drained` is empty, `dead` stopped answering and its VMs are '
            'being placed elsewhere. With running VMs and memory.',
            [
                (f'max by (node, state) (igni_gateway_node_state{{{GATEWAY}}} == 1)', ''),
                (f'max by (node) (igni_gateway_node_running_vms{{{GATEWAY}}})', ''),
                (f'max by (node) (igni_gateway_node_mem_available_mib{{{GATEWAY}}})', ''),
                (f'max by (node) (igni_gateway_node_mem_total_mib{{{GATEWAY}}})', ''),
            ],
            columns={
                'node': 'Node',
                'state': 'State',
                'Value #B': 'Running VMs',
                'Value #C': 'Available',
                'Value #D': 'Memory',
            },
            units={'Value #B': 'short', 'Value #C': 'decmbytes', 'Value #D': 'decmbytes'},
            mappings={
                'State': [
                    {
                        'type': 'value',
                        'options': {
                            'active': {'color': 'green', 'index': 0},
                            'suspect': {'color': 'orange', 'index': 1},
                            'draining': {'color': 'blue', 'index': 2},
                            'drained': {'color': 'text', 'index': 3},
                            'dead': {'color': 'red', 'index': 4},
                        },
                    }
                ]
            },
            sort_by='node',
            join_on='node',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Node memory available',
            "Each node's available memory as a share of its total. Below about 10 % the node reclaims "
            'balloons and refuses placements; sustained, it needs fewer VMs or more memory.',
            [
                (
                    ratio(
                        f'sum by (igni_node_id) (igni_node_memory_available_bytes{{{NODE}}})',
                        f'sum by (igni_node_id) (igni_node_memory_total_bytes{{{NODE}}})',
                    ),
                    '{{igni_node_id}}',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'red'), (0.1, 'transparent')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Room for new VMs',
            'Memory each node offers new VMs after its reserve and the memory already granted. It goes '
            'negative when grants exceed what is free; wakes then queue or go to another node.',
            [(f'sum by (igni_node_id) (igni_node_placement_free_bytes{{{NODE}}})', '{{igni_node_id}}')],
            unit='bytes',
            min_zero=False,
            thresholds=[(None, 'red'), (0, 'transparent')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Node CPU busy',
            "The share of each node's CPU time not idle (user, system, iowait and steal together), from "
            'each node agent. Steal above a few percent on a cloud node means the hypervisor below is '
            "oversubscribed. igni server's CPUs in use against CPUs is in the last row.",
            [
                (
                    '1 - '
                    + ratio(
                        f'sum by (igni_node_id) (rate(igni_node_cpu_seconds_total{{{NODE}, igni_cpu_mode="idle"}}[{RATE}]))',
                        f'sum by (igni_node_id) (rate(igni_node_cpu_seconds_total{{{NODE}}}[{RATE}]))',
                    ),
                    '{{igni_node_id}}',
                )
            ],
            unit='percentunit',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Load per CPU',
            "The one-minute load average divided by the node's CPUs. Above 1 work is waiting for a "
            'CPU, and VMs on that node feel slow.',
            [
                (
                    ratio(
                        f'max by (igni_node_id) (igni_node_load1_ratio{{{NODE}}})',
                        f'max by (igni_node_id) (igni_node_cpus{{{NODE}}})',
                    ),
                    '{{igni_node_id}}',
                )
            ],
            unit='short',
            thresholds=[(None, 'transparent'), (1, 'red')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Autoscaling',
            'Nodes the autoscaler wants against nodes serving. A lasting gap means the scale-out '
            'signal is not being acted on by whatever provisions your nodes.',
            [
                (f'max(igni_gateway_autoscale_desired_nodes{{{GATEWAY}}})', 'desired'),
                (f'max(igni_gateway_autoscale_serving_nodes{{{GATEWAY}}})', 'serving'),
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Node memory: committed against the reserve',
            'Per node (Fleet 0.1.16 and later): `committed` is what VMs back, what they were granted and do '
            "not back yet, the host's other anonymous memory (the node agent's included), shmem and kernel "
            'memory; `granted, not backed` the part of the grants the guests may still touch; `available` the '
            "kernel's MemAvailable; `reserve` the host reserve (`[memory] host_reserve_mib`), which no "
            'placement and no balloon grow may take. With committed close to total less the reserve, the '
            'node takes no more VMs and refuses grows.',
            [
                (f'max by (igni_node_id) (igni_node_memory_total_bytes{{{NODE}}})', '{{igni_node_id}} total'),
                (f'max by (igni_node_id) (igni_node_memory_committed_bytes{{{NODE}}})', '{{igni_node_id}} committed'),
                (
                    f'max by (igni_node_id) (igni_node_memory_granted_unbacked_bytes{{{NODE}}})',
                    '{{igni_node_id}} granted, not backed',
                ),
                (f'max by (igni_node_id) (igni_node_memory_available_bytes{{{NODE}}})', '{{igni_node_id}} available'),
                (f'max by (igni_node_id) (igni_node_memory_reserve_bytes{{{NODE}}})', '{{igni_node_id}} reserve'),
            ],
            unit='bytes',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Node memory pressure',
            "The host's memory pressure on each node (Fleet 0.1.16 and later, from /proc/pressure/memory, "
            'over the last 10 s): `some` is the share of time some task stalled waiting for memory, `full` '
            'the share every task did. Sustained `full` means the node is thrashing; worth an alert.',
            [
                (f'max by (igni_node_id) (igni_node_memory_pressure_some_ratio{{{NODE}}})', '{{igni_node_id}} some'),
                (f'max by (igni_node_id) (igni_node_memory_pressure_full_ratio{{{NODE}}})', '{{igni_node_id}} full'),
            ],
            unit='percentunit',
            thresholds=[(None, 'transparent'), (0.1, 'red')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Balloon grows refused per hour',
            'Per node (Fleet 0.1.16 and later): balloon grows refused because the host had no room above its '
            'reserve and low watermark (the guest waits while paused and idle VMs make room), grows that got '
            "only part of what they asked, and guests' own out-of-memory deflates that took the host below "
            'its reserve (the host cannot refuse those).',
            [
                (
                    f'sum by (igni_node_id) (rate(igni_node_balloon_grows_refused_total{{{NODE}}}[{RATE}])) * 3600',
                    '{{igni_node_id}} refused',
                ),
                (
                    f'sum by (igni_node_id) (rate(igni_node_balloon_grows_partial_total{{{NODE}}}[{RATE}])) * 3600',
                    '{{igni_node_id}} partial',
                ),
                (
                    f'sum by (igni_node_id) (rate(igni_node_balloon_oom_deflates_below_reserve_total{{{NODE}}}[{RATE}])) * 3600',
                    '{{igni_node_id}} deflated below reserve',
                ),
            ],
        ),
        w=8,
    )

    g.add(
        timeseries(
            'Node disks: share used',
            "How full each node's filesystems are, from each node agent every 30 s: `data` is its data "
            'directory (memory state, warm bases, layers, the journal unless it is elsewhere), `volumes` '
            'the volume storage when it is another filesystem. A node near full cannot suspend VMs to disk.',
            [
                (
                    f'max by (igni_node_id, igni_disk) (igni_node_disk_used_bytes{{{NODE}}}) '
                    f'/ max by (igni_node_id, igni_disk) (igni_node_disk_size_bytes{{{NODE}}})',
                    '{{igni_node_id}} {{igni_disk}}',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.8, 'orange'), (0.9, 'red')],
        ),
        w=12,
    )
    g.add(
        timeseries(
            'Node disks: free',
            "Space still free to the node agent on each node's filesystems (`data`, `volumes`), from each "
            'node agent every 30 s. Compare with "Disk the VMs hold per node" below: what their own '
            'volumes and memory state take.',
            [
                (
                    f'max by (igni_node_id, igni_disk) (igni_node_disk_available_bytes{{{NODE}}})',
                    '{{igni_node_id}} {{igni_disk}}',
                )
            ],
            unit='bytes',
        ),
        w=12,
    )
    g.add(
        timeseries(
            'Node lifecycle events per hour',
            'What the node agents did: idle suspends, memory-pressure reclaims, pauses, hot and cold '
            'resumes, placements refused and more, per hour. Pressure reclaims and placements refused '
            'are the ones that mean a node is short of memory; from Fleet 0.1.16 also `grant_reclaims` (idle '
            'VMs shrunk back to their normal size to make room) and `deflate_off_starts` (VMs started with '
            "their balloon's deflate on OOM off).",
            [(f'sum by (igni_event) (rate(igni_node_events_total{{{NODE}}}[{RATE}])) * 3600', '{{igni_event}}')],
            stack=True,
        ),
        w=24,
        h=7,
    )
    g.row('Per VM')
    g.add(
        timeseries(
            'Busiest VMs by CPU',
            'The ten VMs using the most CPU, in vCPUs (1.0 is one vCPU fully busy), labelled by '
            'producer (a person, app or space; e-mail ids are digested) and node.',
            [
                (
                    f'topk(10, sum by (igni_producer_id, igni_node_id) (rate(igni_node_vm_cpu_seconds_total{{{NODE_VM}}}[{RATE}])))',
                    '{{igni_producer_id}} on {{igni_node_id}}',
                )
            ],
            unit='short',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Largest VMs by memory',
            "The ten VMs holding the most host memory (their cgroup's memory, else the process RSS). "
            'Compare with their ceiling below: a VM at its ceiling is swapping or being ballooned.',
            [
                (
                    f'topk(10, max by (igni_producer_id, igni_node_id) (igni_node_vm_memory_used_bytes{{{NODE_VM}}}))',
                    '{{igni_producer_id}} on {{igni_node_id}}',
                )
            ],
            unit='bytes',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Memory: used, guest size, ballooned',
            'Across the selected VMs: host memory used, what the guests have now (ceiling less balloon) '
            "and the balloon held back. The balloon is how a node gives idle guests' memory to others.",
            [
                (f'sum(igni_node_vm_memory_used_bytes{{{NODE_VM}}})', 'used'),
                (f'sum(igni_node_vm_memory_size_bytes{{{NODE_VM}}})', 'guest size'),
                (f'sum(igni_node_vm_balloon_bytes{{{NODE_VM}}})', 'ballooned'),
                (f'sum(igni_node_vm_memory_ceiling_bytes{{{NODE_VM}}})', 'ceiling'),
            ],
            unit='bytes',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Disk I/O, busiest VMs',
            'Bytes per second the five busiest VMs read from and wrote to storage, from each node agent. '
            'A workspace writing heavily for a long time is building or indexing something large. '
            "igni server's per-organisation view is in the row below.",
            [
                (
                    f'topk(5, sum by (igni_producer_id) (rate(igni_node_vm_disk_read_bytes_total{{{NODE_VM}}}[{RATE}])))',
                    'read {{igni_producer_id}}',
                ),
                (
                    f'topk(5, sum by (igni_producer_id) (rate(igni_node_vm_disk_written_bytes_total{{{NODE_VM}}}[{RATE}])))',
                    'written {{igni_producer_id}}',
                ),
            ],
            unit='Bps',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Network, busiest VMs',
            'Bytes per second the five busiest VMs sent and received on their network interface: model '
            "calls through igni server, package downloads, git. From each node agent; igni server's "
            'per-organisation view is in the row below. Internet access refused is in the node events above.',
            [
                (
                    f'topk(5, sum by (igni_producer_id) (rate(igni_node_vm_network_transmit_bytes_total{{{NODE_VM}}}[{RATE}])))',
                    'sent {{igni_producer_id}}',
                ),
                (
                    f'topk(5, sum by (igni_producer_id) (rate(igni_node_vm_network_receive_bytes_total{{{NODE_VM}}}[{RATE}])))',
                    'received {{igni_producer_id}}',
                ),
            ],
            unit='Bps',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Connections and paused VMs',
            'Client connections relayed to the selected VMs, and how many of them are paused in place '
            '(holding memory, resuming instantly).',
            [
                (f'sum(igni_node_vm_connections{{{NODE_VM}}})', 'connections'),
                (f'sum(igni_node_vm_paused_ratio{{{NODE_VM}}})', 'paused VMs'),
            ],
        ),
        w=8,
    )

    g.add(
        timeseries(
            'Fullest workspace volumes',
            'The ten workspace volumes (their workspace and writable layer) with the largest share used, '
            "as the guest's own filesystem counts it, from each node agent every 30 s. A volume near "
            "full stops the workspace writing; grow it with the VM profile's volume size.",
            [
                (
                    f'topk(10, max by (igni_producer_id, igni_node_id) (igni_node_vm_disk_used_bytes{{{NODE_VM}, igni_disk="volume"}}) '
                    f'/ max by (igni_producer_id, igni_node_id) (igni_node_vm_disk_size_bytes{{{NODE_VM}, igni_disk="volume"}}))',
                    '{{igni_producer_id}} on {{igni_node_id}}',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.8, 'orange'), (0.9, 'red')],
            legend_calcs=('lastNotNull',),
        ),
        w=8,
    )
    g.add(
        table(
            'Disk used by each VM',
            "Each running or paused VM's own disks now, from its node agent: its volume used and its size "
            '(as its guest\'s filesystem counts them), what the node holds for the volume ("Held": freed '
            'blocks stay allocated, as the volume is encrypted and discards do not reach the image), and '
            'its memory state on the node. A volume with no "used" is on a guest image too old to report it.',
            [
                (f'max by (igni_producer_id) (igni_node_vm_disk_used_bytes{{{NODE_VM}, igni_disk="volume"}})', ''),
                (f'max by (igni_producer_id) (igni_node_vm_disk_size_bytes{{{NODE_VM}, igni_disk="volume"}})', ''),
                (f'max by (igni_producer_id) (igni_node_vm_disk_allocated_bytes{{{NODE_VM}, igni_disk="volume"}})', ''),
                (f'max by (igni_producer_id) (igni_node_vm_disk_used_bytes{{{NODE_VM}, igni_disk="memory"}})', ''),
            ],
            columns={
                'igni_producer_id': 'VM',
                'Value #A': 'Used',
                'Value #B': 'Size',
                'Value #C': 'Held',
                'Value #D': 'Memory',
            },
            units={'Value #A': 'bytes', 'Value #B': 'bytes', 'Value #C': 'bytes', 'Value #D': 'bytes'},
            sort_by='Value #A',
            join_on='igni_producer_id',
            filterable=False,
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Disk the VMs hold per node',
            "What the selected VMs' own disks hold on each node, by disk: `volume` (the volume storage's "
            'blocks for their workspaces) and `memory` (their memory state). The read-only image, layers '
            'and warm bases are shared by every VM booted from them and are not counted here.',
            [
                (
                    f'sum by (igni_node_id, igni_disk) (igni_node_vm_disk_allocated_bytes{{{NODE_VM}, igni_disk_shared="false"}})',
                    '{{igni_node_id}} {{igni_disk}}',
                )
            ],
            unit='bytes',
            stack=True,
        ),
        w=8,
    )

    g.row('Workspaces and nodes as igni server sees them')
    g.add(
        timeseries(
            'Workspace network per organisation',
            "Bytes per second all of an organisation's workspaces receive and transmit, from "
            "the Fleet snapshot igni server reads for the portal's Cloud page (the maximum across igni "
            'server replicas). It arrives even when the node agents send nothing to your collector; the '
            'node agent\'s own per-VM view is "Network, busiest VMs" above.',
            [
                (
                    f'topk({TOP}, '
                    + org_named(
                        f'sum by (igni_org_id, network_io_direction) (max by (igni_org_id, igni_producer_kind, network_io_direction) (igni_cloud_vm_network_io_rate_bytes_per_second{{{CLOUD}}}))'
                    )
                    + ')',
                    '{{igni_org_name}} {{network_io_direction}}',
                )
            ],
            unit='Bps',
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Workspace disk per organisation',
            "Bytes per second all of an organisation's workspaces read from and write to storage, from "
            "the Fleet snapshot igni server reads for the portal's Cloud page (the maximum across igni "
            'server replicas). The node agent\'s own per-VM view is "Disk I/O, busiest VMs" above.',
            [
                (
                    f'topk({TOP}, '
                    + org_named(
                        f'sum by (igni_org_id, disk_io_direction) (max by (igni_org_id, igni_producer_kind, disk_io_direction) (igni_cloud_vm_disk_io_rate_bytes_per_second{{{CLOUD}}}))'
                    )
                    + ')',
                    '{{igni_org_name}} {{disk_io_direction}}',
                )
            ],
            unit='Bps',
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Workspace memory per organisation',
            "Memory all of an organisation's workspaces use, from the Fleet snapshot igni server reads "
            "for the portal's Cloud page (the maximum across igni server replicas). The node agent's "
            'own per-VM view, with balloons and ceilings, is in the Per VM row above.',
            [
                (
                    f'topk({TOP}, '
                    + org_named(
                        f'sum by (igni_org_id) (max by (igni_org_id, igni_producer_kind) (igni_cloud_vm_memory_usage_bytes{{{CLOUD}}}))'
                    )
                    + ')',
                    '{{igni_org_name}}',
                )
            ],
            unit='bytes',
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Waiting for room per organisation',
            'Wakes waiting for room by organisation and reason, from the Fleet snapshot igni server reads '
            "for the portal's Usage page (Fleet 0.1.17 and later). `org_limit`, `app_limit` and "
            "`profile_limit` wait behind the organisation's own running limits; `memory` waits for a node "
            'with room, which only more capacity fixes.',
            [
                (
                    f'topk({TOP}, '
                    + org_named(f'max by (igni_org_id, igni_queue_reason) (igni_cloud_queue_waiting{{{CLOUD}}})')
                    + ')',
                    '{{igni_org_name}} {{igni_queue_reason}}',
                )
            ],
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Longest wait for room per organisation',
            'How long the oldest wake waiting for room has waited, by organisation and reason, from the '
            "same snapshot. Thirty minutes behind an organisation's own limits raises IgniOrgQueueBacklog; "
            "a long wait for memory is IgniQueueWaitLong, read from the gateway's own histogram.",
            [
                (
                    f'topk({TOP}, '
                    + org_named(f'max by (igni_org_id, igni_queue_reason) (igni_cloud_queue_oldest_seconds{{{CLOUD}}})')
                    + ')',
                    '{{igni_org_name}} {{igni_queue_reason}}',
                )
            ],
            unit='s',
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Traffic by kind of workspace',
            'Network and disk bytes per second by who the workspaces belong to: `person`, `app` or '
            '`space`, across the selected organisations, from the Fleet snapshot igni server reads. '
            'igni server reports traffic by organisation and kind, never by person.',
            [
                (
                    f'sum by (igni_producer_kind, network_io_direction) (max by (igni_org_id, igni_producer_kind, network_io_direction) (igni_cloud_vm_network_io_rate_bytes_per_second{{{CLOUD}}}))',
                    '{{igni_producer_kind}} network {{network_io_direction}}',
                ),
                (
                    f'sum by (igni_producer_kind, disk_io_direction) (max by (igni_org_id, igni_producer_kind, disk_io_direction) (igni_cloud_vm_disk_io_rate_bytes_per_second{{{CLOUD}}}))',
                    '{{igni_producer_kind}} disk {{disk_io_direction}}',
                ),
            ],
            unit='Bps',
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        timeseries(
            'Node CPU in use against CPUs',
            'CPUs busy on each node (its VMs and its own work; 4 is four CPUs fully busy) as a solid '
            'line, and the CPUs it has as a dashed one, from the Fleet snapshot igni server reads. The '
            'node agent\'s own view, split by mode, is "Node CPU busy" above.',
            [
                (f'max by (igni_node_id) (igni_cloud_node_cpu_usage{{{CLOUD_NODE}}})', '{{igni_node_id}} in use'),
                (f'max by (igni_node_id) (igni_cloud_node_cpu_limit{{{CLOUD_NODE}}})', '{{igni_node_id}} CPUs'),
            ],
            legend_calcs=(),
            overrides=[
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'B'},
                    'properties': [
                        {'id': 'custom.lineStyle', 'value': {'fill': 'dash', 'dash': [10, 10]}},
                        {'id': 'custom.fillOpacity', 'value': 0},
                    ],
                }
            ],
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        table(
            'Nodes as igni server sees them',
            'Each node in the Fleet snapshot igni server reads: its VMs, the memory in use and the memory '
            "it can give VMs (its CPUs are in the graph beside). The same figures as the portal's Cloud "
            'page; the gateway\'s own view is "Node states" above.',
            [
                (f'max by (igni_node_id) (igni_cloud_node_vms{{{CLOUD_NODE}}})', ''),
                (f'max by (igni_node_id) (igni_cloud_node_memory_usage_bytes{{{CLOUD_NODE}}})', ''),
                (f'max by (igni_node_id) (igni_cloud_node_memory_limit_bytes{{{CLOUD_NODE}}})', ''),
            ],
            columns={
                'igni_node_id': 'Node',
                'Value #A': 'VMs',
                'Value #B': 'Memory in use',
                'Value #C': 'Memory',
            },
            units={'Value #A': 'short', 'Value #B': 'bytes', 'Value #C': 'bytes'},
            widths={'igni_node_id': 110, 'Value #A': 70},
            filterable=False,
            sort_by='igni_node_id',
            join_on='igni_node_id',
        ),
        w=12,
        h=LIST_H,
    )

    g.add(
        timeseries(
            'Workspace disk used per organisation',
            "Disk space all of an organisation's workspaces use on their own disks (volume: what their "
            "guests' filesystems use; memory: their memory state on the node), from the Fleet snapshot "
            "igni server reads for the portal's Usage page (the maximum across igni server replicas). "
            'Shared read-only disks are not counted. Per VM, see "Disk used by each VM" above.',
            [
                (
                    f'topk({TOP}, '
                    + org_named(
                        f'sum by (igni_org_id, igni_disk) (max by (igni_org_id, igni_producer_kind, igni_disk) (igni_cloud_vm_disk_usage_bytes{{{CLOUD}}}))'
                    )
                    + ')',
                    '{{igni_org_name}} {{igni_disk}}',
                ),
                (
                    f'topk({TOP}, '
                    + org_named(
                        f'sum by (igni_org_id, igni_disk) (max by (igni_org_id, igni_producer_kind, igni_disk) (igni_cloud_vm_disk_limit_bytes{{{CLOUD}}}))'
                    )
                    + ')',
                    '{{igni_org_name}} {{igni_disk}} size',
                ),
            ],
            unit='bytes',
            legend_calcs=(),
        ),
        w=12,
        h=LIST_H,
    )
    g.add(
        table(
            'Node disks as igni server sees them',
            "Each node's filesystems in the Fleet snapshot igni server reads: used against size, by disk "
            '(`data`, the data directory; `volumes`, the volume storage when it is another filesystem). The '
            'same figures a super admin sees under Usage; the node agent\'s own view is "Node disks" above.',
            [
                (f'max by (igni_node_id, igni_disk) (igni_cloud_node_disk_usage_bytes{{{CLOUD_NODE}}})', ''),
                (f'max by (igni_node_id, igni_disk) (igni_cloud_node_disk_limit_bytes{{{CLOUD_NODE}}})', ''),
            ],
            columns={'igni_node_id': 'Node', 'igni_disk': 'Disk', 'Value #A': 'Used', 'Value #B': 'Size'},
            units={'Value #A': 'bytes', 'Value #B': 'bytes'},
            widths={'igni_node_id': 110, 'igni_disk': 90},
            filterable=False,
            sort_by='igni_node_id',
        ),
        w=12,
        h=LIST_H,
    )

    g.row('Licence and background work')
    licence = stat(
        'Licence',
        "The Fleet licence's state: `valid`, `grace` (expired, still serving for its grace days), "
        '`read_only` (workspaces no longer wake) or `unlicensed`.',
        [(f'max by (state) (igni_gateway_licence_state{{{GATEWAY}}}) == 1', '{{state}}')],
        graph=False,
        no_value='not reporting',
    )
    licence['options']['textMode'] = 'name'
    licence['options']['colorMode'] = 'background'
    licence['fieldConfig']['defaults']['color'] = {'mode': 'fixed', 'fixedColor': 'green'}
    licence['fieldConfig']['overrides'] = [
        _color('grace', 'orange'),
        _color('read_only', 'red'),
        _color('unlicensed', 'red'),
    ]
    g.add(licence, w=8, h=4)
    g.add(
        stat(
            'People against the band',
            "People counted against the licence's band, over the band. Above the band new workspaces "
            'are refused (`wakes_refused{why="band"}`).',
            [
                (
                    f'max(igni_gateway_licence_people{{{GATEWAY}}}) / max(igni_gateway_licence_band{{{GATEWAY}}})',
                    'of band',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.9, 'orange'), (1.0001, 'red')],
            graph=False,
        ),
        w=8,
        h=4,
    )
    g.add(
        stat(
            'Erasures overdue',
            'Workspace erasures past their due time, and how long the oldest is overdue. An erasure '
            'is a deletion you have promised; overdue ones are a compliance question.',
            [(f'max(igni_gateway_erasures_overdue{{{GATEWAY}}})', 'overdue')],
            thresholds=[(None, 'green'), (1, 'red')],
            decimals=0,
            graph=False,
        ),
        w=8,
        h=4,
    )
    g.add(
        timeseries(
            'Background jobs failing, by kind',
            'Background jobs (event delivery, provisioning, moves, erasures, layer builds, health '
            'polls...) that failed per hour, by kind. `later` (retry) is normal; `failed` is not.',
            [
                (
                    f'sum by (kind) (rate(igni_gateway_jobs_total{{{GATEWAY}, outcome="failed"}}[{RATE}])) * 3600',
                    '{{kind}}',
                )
            ],
            stack=True,
        ),
        w=12,
    )
    g.add(
        timeseries(
            'Jobs waiting',
            'Background jobs waiting to run, by kind and class. A queue that only grows means a '
            'worker is stuck or the database is slow.',
            [(f'sum by (kind) (igni_gateway_queue_depth{{{GATEWAY}}})', '{{kind}}')],
            stack=True,
        ),
        w=12,
    )
    variables = _metrics_vars(
        query_var('node', 'Node', f'label_values(igni_node_vms{{job=~".*igni-node-agent", {ENV}}}, igni_node_id)'),
        named_var(
            'org',
            'Organisation',
            'igni_org_id',
            'igni_org_name',
            org_named(
                f'max by (igni_org_id) (last_over_time(igni_node_vm_memory_used_bytes{{job=~".*igni-node-agent", {ENV}}}[$__range]) '
                f'or last_over_time(igni_cloud_vms{{{SERVER}}}[$__range]))'
            ),
        ),
    )
    return dashboard(
        'igni-otel-fleet',
        'igni · Cloud workspaces & Fleet',
        'Cloud workspaces on Fleet: VMs by state, wakes and their failures, wake and suspend times, '
        'snapshots and layer builds, node capacity, per-VM CPU, memory, disk and network, the licence '
        'and background work.',
        g,
        variables,
    )


# ── Extensions ─────────────────────────────────────────────────────────────

EXT = f'igni_extension_id=~"$extension", {ENV}'


def _either(new: str, old: str) -> str:
    """The newer HTTP conventions' series, or the older ones' where an extension has not opted in."""
    return f'({new}) or ({old})'


def extensions() -> dict[str, Any]:
    g = Layout()
    g.row('Requests')
    g.add(
        timeseries(
            'HTTP requests per extension',
            "Requests per second each extension's service answered. Extensions report the older HTTP "
            'metric (`http.server.duration`, ms) unless they set `OTEL_SEMCONV_STABILITY_OPT_IN=http`; '
            'the panel reads whichever is there.',
            [
                (
                    _either(
                        f'sum by (igni_extension_id) (rate(http_server_request_duration_seconds_count{{{EXT}}}[{RATE}]))',
                        f'sum by (igni_extension_id) (rate(http_server_duration_milliseconds_count{{{EXT}}}[{RATE}]))',
                    ),
                    '{{igni_extension_id}}',
                )
            ],
            unit='reqps',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'HTTP 5xx share per extension',
            "The share of each extension's responses that were 5xx: the extension failing. Its traces "
            'and log lines are below and in the Trace explorer.',
            [
                (
                    _either(
                        ratio(
                            f'sum by (igni_extension_id) (rate(http_server_request_duration_seconds_count{{{EXT}, http_response_status_code=~"5.."}}[{RATE}]))',
                            f'sum by (igni_extension_id) (rate(http_server_request_duration_seconds_count{{{EXT}}}[{RATE}]))',
                        ),
                        ratio(
                            f'sum by (igni_extension_id) (rate(http_server_duration_milliseconds_count{{{EXT}, http_status_code=~"5.."}}[{RATE}]))',
                            f'sum by (igni_extension_id) (rate(http_server_duration_milliseconds_count{{{EXT}}}[{RATE}]))',
                        ),
                    ),
                    '{{igni_extension_id}}',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.05, 'red')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'HTTP latency per extension (p95)',
            "The 95th-percentile time each extension's service took to answer, in seconds whichever "
            'HTTP metric it reports.',
            [
                (
                    _either(
                        f'histogram_quantile(0.95, sum by (le, igni_extension_id) (rate(http_server_request_duration_seconds_bucket{{{EXT}}}[{RATE}])))',
                        f'histogram_quantile(0.95, sum by (le, igni_extension_id) (rate(http_server_duration_milliseconds_bucket{{{EXT}}}[{RATE}]))) / 1000',
                    ),
                    '{{igni_extension_id}}',
                )
            ],
            unit='s',
        ),
        w=8,
    )

    g.row('Tools and host calls')
    g.add(
        timeseries(
            'Tool calls per minute, by tool and outcome',
            'Calls to each extension tool per minute; `error` is a call that raised (its class is the '
            "trace's `error.type`). Tools are named as in the extension's code.",
            [
                (
                    f'sum by (igni_extension_id, gen_ai_tool_name) (rate(igni_extension_tool_duration_seconds_count{{{EXT}, error_type=""}}[{RATE}])) * 60',
                    '{{igni_extension_id}} {{gen_ai_tool_name}} ok',
                ),
                (
                    f'sum by (igni_extension_id, gen_ai_tool_name) (rate(igni_extension_tool_duration_seconds_count{{{EXT}, error_type!=""}}[{RATE}])) * 60',
                    '{{igni_extension_id}} {{gen_ai_tool_name}} error',
                ),
            ],
            stack=True,
            overrides=[
                {
                    'matcher': {'id': 'byRegexp', 'options': '.* error'},
                    'properties': [{'id': 'color', 'value': {'mode': 'fixed', 'fixedColor': 'red'}}],
                }
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Tool call time, mean',
            "The average time a tool call took, by tool, from the histogram's sum and count. A tool "
            'that slows down here is worth a look at its traces.',
            [
                (
                    ratio(
                        f'sum by (igni_extension_id, gen_ai_tool_name) (rate(igni_extension_tool_duration_seconds_sum{{{EXT}}}[{RATE}]))',
                        f'sum by (igni_extension_id, gen_ai_tool_name) (rate(igni_extension_tool_duration_seconds_count{{{EXT}}}[{RATE}]))',
                    ),
                    '{{igni_extension_id}} {{gen_ai_tool_name}}',
                )
            ],
            unit='s',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Calls to igni (host calls)',
            'Calls each extension made back to igni (`get`, `set`, `call` on a host path such as '
            '`notifications.notify`) per minute, with failures by error class.',
            [
                (
                    f'sum by (igni_extension_id, igni_host_op, igni_host_path) (rate(igni_extension_host_duration_seconds_count{{{EXT}, error_type=""}}[{RATE}])) * 60',
                    '{{igni_extension_id}} {{igni_host_op}} {{igni_host_path}}',
                ),
                (
                    f'sum by (igni_extension_id, igni_host_path, error_type) (rate(igni_extension_host_duration_seconds_count{{{EXT}, error_type!=""}}[{RATE}])) * 60',
                    '{{igni_extension_id}} {{igni_host_path}} failed {{error_type}}',
                ),
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Outgoing HTTP per extension',
            'Requests the extensions made with httpx (their own APIs, igni server, third parties) per '
            'second, and the p95 time they took.',
            [
                (
                    _either(
                        f'sum by (igni_extension_id) (rate(http_client_request_duration_seconds_count{{{EXT}}}[{RATE}]))',
                        f'sum by (igni_extension_id) (rate(http_client_duration_milliseconds_count{{{EXT}}}[{RATE}]))',
                    ),
                    'req/s {{igni_extension_id}}',
                ),
                (
                    _either(
                        f'histogram_quantile(0.95, sum by (le, igni_extension_id) (rate(http_client_request_duration_seconds_bucket{{{EXT}}}[{RATE}])))',
                        f'histogram_quantile(0.95, sum by (le, igni_extension_id) (rate(http_client_duration_milliseconds_bucket{{{EXT}}}[{RATE}]))) / 1000',
                    ),
                    'p95 {{igni_extension_id}}',
                ),
            ],
            overrides=[
                {
                    'matcher': {'id': 'byFrameRefID', 'options': 'B'},
                    'properties': [{'id': 'unit', 'value': 's'}, {'id': 'custom.axisPlacement', 'value': 'right'}],
                }
            ],
        ),
        w=12,
    )
    g.add(
        timeseries(
            'MCP requests by method',
            'MCP requests igni sent each extension (`tools/call <tool>`, `tools/list`, ...), from the '
            'span metrics, with the error share. The MCP library names these spans; they carry the '
            'trace igni started.',
            [
                (
                    f'sum by (service_name, span_name) (rate(traces_span_metrics_calls_total{{service_name=~"$extension", span_kind="SPAN_KIND_SERVER", span_name=~"tools/.*|prompts/.*|resources/.*", {ENV}}}[{RATE}]))',
                    '{{service_name}} {{span_name}}',
                )
            ],
            unit='reqps',
        ),
        w=12,
    )
    g.add(
        logs(
            'Extension logs',
            'Log lines from the selected extensions (`service.name` is the extension id). igni-service '
            'always exports its logs; igni-extension only with `IGNI_OTEL_CAPTURE_CONTENT=true`.',
            '{service_name=~"$extension"}',
        ),
        w=24,
    )
    variables = [
        datasource_var('datasource', 'Metrics', 'prometheus'),
        ENV_VAR,
        # `.+`: the logs panel's selector needs a matcher that is never empty.
        query_var(
            'extension',
            'Extension',
            f'label_values({{igni_extension_id!="", {ENV}}}, igni_extension_id)',
            all_value='.+',
        ),
        datasource_var('logs', 'Logs', 'loki'),
    ]
    return dashboard(
        'igni-otel-extensions',
        'igni · Extensions',
        'Every extension, by its id: HTTP requests, errors and latency, tool calls and their time, calls '
        'back to igni, outgoing HTTP, MCP requests and logs.',
        g,
        variables,
    )


# ── Artifacts ──────────────────────────────────────────────────────────────

#: The Artifacts service and its extension in igni both report as the extension's id.
ART = f'igni_extension_id="igni.artifacts", {ENV}'
#: The embedder reports by its own `service.name`.
EMB = f'job=~"(.*/)?igni-artifacts-embedder", {ENV}'


def artifacts() -> dict[str, Any]:
    g = Layout()
    g.row('Health')
    g.add(
        stat(
            'Reporting',
            'Whether the Artifacts service (with its extension, under the extension id) and its embedder are '
            'sending telemetry. Not reporting means no collector is set for it or it is down: each needs '
            '`OTEL_EXPORTER_OTLP_ENDPOINT`.',
            [
                (f'count(target_info{{{ART}}}) > bool 0', 'service'),
                (f'count(target_info{{{EMB}}}) > bool 0', 'embedder'),
            ],
            mappings=_UP_DOWN,
            thresholds=[(None, 'red'), (1, 'green')],
            graph=False,
            no_value='not reporting',
        ),
        w=6,
        h=5,
    )
    g.add(
        timeseries(
            'Requests per second',
            "Requests the Artifacts service answered: the extension's page, igni's agents and apps calling it. "
            'Read from whichever HTTP metric it reports.',
            [
                (
                    _either(
                        f'sum(rate(http_server_request_duration_seconds_count{{{ART}}}[{RATE}]))',
                        f'sum(rate(http_server_duration_milliseconds_count{{{ART}}}[{RATE}]))',
                    ),
                    'requests',
                )
            ],
            unit='reqps',
        ),
        w=6,
        h=5,
    )
    g.add(
        timeseries(
            'Server errors (5xx share)',
            "The share of Artifacts' responses that were 5xx: the service failing, not a caller being refused. "
            'Its log lines are at the bottom and its traces in the Trace explorer.',
            [
                (
                    _either(
                        ratio(
                            f'sum(rate(http_server_request_duration_seconds_count{{{ART}, http_response_status_code=~"5.."}}[{RATE}]))',
                            f'sum(rate(http_server_request_duration_seconds_count{{{ART}}}[{RATE}]))',
                        ),
                        ratio(
                            f'sum(rate(http_server_duration_milliseconds_count{{{ART}, http_status_code=~"5.."}}[{RATE}]))',
                            f'sum(rate(http_server_duration_milliseconds_count{{{ART}}}[{RATE}]))',
                        ),
                    ),
                    '5xx',
                )
            ],
            unit='percentunit',
            thresholds=[(None, 'green'), (0.05, 'red')],
        ),
        w=6,
        h=5,
    )
    g.add(
        timeseries(
            'Request time (p95)',
            'The 95th-percentile time the Artifacts service took to answer a request, in seconds. igni gives a '
            "call from the extension's page 30 seconds before it gives up.",
            [
                (
                    _either(
                        f'histogram_quantile(0.95, sum by (le) (rate(http_server_request_duration_seconds_bucket{{{ART}}}[{RATE}])))',
                        f'histogram_quantile(0.95, sum by (le) (rate(http_server_duration_milliseconds_bucket{{{ART}}}[{RATE}]))) / 1000',
                    ),
                    'p95',
                )
            ],
            unit='s',
            thresholds=[(None, 'green'), (20, 'orange'), (30, 'red')],
        ),
        w=6,
        h=5,
    )

    g.row('Documents')
    g.add(
        timeseries(
            'Versions written per minute',
            'New versions of documents per minute. `refused` is a write that did not happen, by its error type: '
            "`ChainConflict` when the writer's base was behind the latest version, `NotAWriter` when they may "
            'not write it.',
            [
                (
                    f'sum(rate(igni_artifacts_versions_written_total{{{ART}, outcome="written"}}[{RATE}])) * 60',
                    'written',
                ),
                (
                    f'sum by (error_type) (rate(igni_artifacts_versions_written_total{{{ART}, outcome="refused"}}[{RATE}])) * 60',
                    'refused {{error_type}}',
                ),
            ],
            overrides=[_color('written', 'green')],
        ),
        w=16,
    )
    g.add(
        stat(
            'People in documents now',
            'Open connections to document rooms, which show who else has a document open. Summed over the '
            "service's processes; nothing is locked by being there.",
            [(f'sum(igni_artifacts_room_occupants{{{ART}}})', 'people')],
            decimals=0,
            graph=True,
        ),
        w=8,
    )

    g.row('Out of date')
    g.add(
        timeseries(
            'Reading what is out of date (p50, p95)',
            "Time to work out what a moved source has put out of date: `tree` is one document's tree, `whole` "
            'the whole chain a "fix the whole tree" run starts from. It grows with the organisation\'s links; '
            "above 20 seconds a page call is close to igni's 30-second limit.",
            [
                (p(0.5, 'igni_artifacts_staleness_duration_seconds', ART, 'read'), 'p50 {{read}}'),
                (p(0.95, 'igni_artifacts_staleness_duration_seconds', ART, 'read'), 'p95 {{read}}'),
            ],
            unit='s',
            thresholds=[(None, 'green'), (20, 'orange'), (30, 'red')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Documents fixed by whole-tree runs, per hour',
            'Each document a "fix the whole tree" run finished, by outcome: `resolved` got a new version, '
            '`verified` needed none, `failed` was left for a person (its reason is on the run in the page), '
            '`waiting` waits on a source above it.',
            [
                (
                    f'sum by (outcome) (rate(igni_artifacts_run_documents_total{{{ART}}}[{RATE}])) * 3600',
                    '{{outcome}}',
                )
            ],
            overrides=[_color('failed', 'red'), _color('resolved', 'green')],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Answers from the model (p95)',
            'Time for igni to write one update, by where it came from: `model` is the model in use asked '
            "directly, `session` igni's agent in a session of its own (an older igni). Most of a run's time.",
            [(p(0.95, 'igni_artifacts_completion_duration_seconds', ART, 'step'), '{{step}}')],
            unit='s',
        ),
        w=8,
    )

    g.row('Storage and search')
    g.add(
        timeseries(
            'Document graph calls (p95)',
            "Time of calls to the organisation's Neo4j graph: `query` is Cypher from igni's archivist or an "
            'app, `search` finding passages by meaning, `ping` the readiness check.',
            [(p(0.95, 'igni_artifacts_graph_duration_seconds', ART, 'op'), '{{op}}')],
            unit='s',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Document graph errors per minute',
            "Graph calls that failed, by operation and error type. Errors on `ping` mean an organisation's graph "
            'is unreachable; on `query`, usually a Cypher the database refused.',
            [
                (
                    f'sum by (op, error_type) (rate(igni_artifacts_graph_duration_seconds_count{{{ART}, error_type!=""}}[{RATE}])) * 60',
                    '{{op}} {{error_type}}',
                )
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Embedder time (p95)',
            'Time the embedder took to encode one request, by operation (`embed` for new versions and queries, '
            '`rerank` for search) and batch size. It runs on CPU: a long `embed` of a large batch is a big document.',
            [(p(0.95, 'igni_artifacts_embedder_duration_seconds', EMB, 'op, batch'), '{{op}} {{batch}}')],
            unit='s',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'New organisation databases',
            "Time to make an organisation's own database the first time it uses Artifacts (created from a "
            'template and migrated). Rare; a failure here means that organisation cannot use Artifacts.',
            [
                (
                    f'sum(rate(igni_artifacts_tenant_provision_duration_seconds_count{{{ART}}}[{RATE}])) * 3600',
                    'per hour',
                ),
                (p(0.95, 'igni_artifacts_tenant_provision_duration_seconds', ART), 'p95 seconds'),
            ],
        ),
        w=24,
        h=7,
    )

    g.row('Traces and logs')
    g.add(
        traces_table(
            'Slowest Artifacts requests',
            'The slowest traces through the Artifacts service in the range: a request, a whole-tree run or a '
            'search, with every call it made below it. Open one in the Trace explorer.',
            '{ resource.igni.extension.id = "igni.artifacts" && span.kind = server } | select(span.http.route)',
        ),
        w=24,
    )
    g.add(
        logs(
            'Artifacts logs',
            'Log lines from the Artifacts service and its embedder, scrubbed of credentials before they leave. '
            'No document text, comment or query is in them.',
            '{service_name=~"igni.artifacts|igni-artifacts|igni-artifacts-embedder"}',
        ),
        w=24,
    )
    variables = [
        datasource_var('datasource', 'Metrics', 'prometheus'),
        ENV_VAR,
        datasource_var('logs', 'Logs', 'loki'),
        datasource_var('traces', 'Traces', 'tempo'),
    ]
    return dashboard(
        'igni-otel-artifacts',
        'igni · Artifacts',
        'The Artifacts module: requests and errors, versions written, what is out of date and how whole-tree '
        'runs go, the document graph, the embedder, and its traces and logs.',
        g,
        variables,
    )


# ── App sessions ───────────────────────────────────────────────────────────

APP = f'service_name="igni-app", igni_app_host=~"$host", {ENV}'
APP_JOB = f'job=~"(.*/)?igni-app", igni_app_host=~"$host", {ENV}'
SPAN_CALLS = 'traces_span_metrics_calls_total'
SPAN_TIME = 'traces_span_metrics_duration_seconds'


def app() -> dict[str, Any]:
    g = Layout()
    g.row('Answers')
    g.add(
        timeseries(
            'Time to first event (p50, p95)',
            'From a person sending a message in the igni app to the first event of the answer arriving '
            'in the window: what "igni feels slow" means. Includes the network, igni, igni server and '
            "the model's first token. By window kind (desktop or web).",
            [
                (
                    f'histogram_quantile(0.5, sum by (le, igni_app_host) (rate(igni_app_run_time_to_first_event_milliseconds_bucket{{{APP_JOB}}}[{RATE}])))',
                    'p50 {{igni_app_host}}',
                ),
                (
                    f'histogram_quantile(0.95, sum by (le, igni_app_host) (rate(igni_app_run_time_to_first_event_milliseconds_bucket{{{APP_JOB}}}[{RATE}])))',
                    'p95 {{igni_app_host}}',
                ),
            ],
            unit='ms',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Runs per minute and how they failed',
            'Runs the window started per minute, and the ones that ended in error by `error.type`: '
            '`error` (an error frame), `timeout`, `disconnected` (the connection to igni dropped), '
            '`connection_moved` (another window took over), `run_error` (the run failed: a 429, a dropped model '
            'connection; igni-app 1.0.20 and later).',
            [
                (f'sum(rate({SPAN_CALLS}{{{APP}, span_name="run"}}[{RATE}])) * 60', 'runs'),
                (
                    f'sum by (error_type) (rate({SPAN_CALLS}{{{APP}, span_name="run", status_code="STATUS_CODE_ERROR"}}[{RATE}])) * 60',
                    'failed: {{error_type}}',
                ),
            ],
            overrides=[
                {
                    'matcher': {'id': 'byRegexp', 'options': 'failed.*'},
                    'properties': [{'id': 'custom.drawStyle', 'value': 'bars'}],
                }
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Whole run time (p50, p95)',
            "From sending a message to the run's end in the window: the whole answer, tool calls and "
            'approvals included. Approvals a person takes long to answer make this long by design.',
            [
                (p(0.5, SPAN_TIME, f'{APP}, span_name="run"'), 'p50'),
                (p(0.95, SPAN_TIME, f'{APP}, span_name="run"'), 'p95'),
            ],
            unit='s',
        ),
        w=8,
    )

    g.row('Talking to igni')
    g.add(
        timeseries(
            'RPC time by method (p95)',
            "The 95th-percentile round trip of the window's calls to igni (`rpc <method>`), the slowest "
            'ten. These are what the window waits on to list sessions, open one or change a setting.',
            [
                (
                    f'topk(10, histogram_quantile(0.95, sum by (le, span_name) (rate({SPAN_TIME}_bucket{{{APP}, span_name=~"rpc .*"}}[{RATE}]))))',
                    '{{span_name}}',
                )
            ],
            unit='s',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'RPC failures per minute',
            "Window calls to igni that failed, by method and `error.type` (igni's reply code, "
            '`timeout`, `disconnected`).',
            [
                (
                    f'sum by (span_name, error_type) (rate({SPAN_CALLS}{{{APP}, span_name=~"rpc .*", status_code="STATUS_CODE_ERROR"}}[{RATE}])) * 60',
                    '{{span_name}} {{error_type}}',
                )
            ],
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Commands and approvals',
            'Slash commands per minute by name (only the name; arguments are never recorded) and '
            'approval answers a person sent.',
            [
                (
                    f'sum by (igni_command) (rate({SPAN_CALLS}{{{APP}, span_name="command"}}[{RATE}])) * 60',
                    '{{igni_command}}',
                ),
                (f'sum(rate({SPAN_CALLS}{{{APP}, span_name="approval"}}[{RATE}])) * 60', 'approvals'),
            ],
            stack=True,
        ),
        w=8,
    )

    g.row('The window and the desktop app')
    g.add(
        timeseries(
            'Page load (p50, p95)',
            "Time for the igni app's window to load, by navigation kind (`navigate`, `reload`, ...). "
            'Long loads on the desktop app usually mean the local backend was slow to answer.',
            [
                (
                    f'histogram_quantile(0.5, sum by (le, igni_page_navigation) (rate(igni_app_page_load_milliseconds_bucket{{{APP_JOB}}}[{RATE}])))',
                    'p50 {{igni_page_navigation}}',
                ),
                (
                    f'histogram_quantile(0.95, sum by (le, igni_page_navigation) (rate(igni_app_page_load_milliseconds_bucket{{{APP_JOB}}}[{RATE}])))',
                    'p95 {{igni_page_navigation}}',
                ),
            ],
            unit='ms',
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Uncaught errors in the window',
            'JavaScript errors nothing caught, per hour, by type and where they were raised (`window` '
            'or an unhandled `promise`). The trace of each has the file and line.',
            [
                (
                    f'sum by (error_type, igni_error_source) (rate({SPAN_CALLS}{{{APP}, span_name="uncaught error"}}[{RATE}])) * 3600',
                    '{{error_type}} ({{igni_error_source}})',
                )
            ],
            stack=True,
        ),
        w=8,
    )
    g.add(
        timeseries(
            'Desktop backend starts',
            "Starts of the desktop app's local igni backend per hour, by trigger: `launch`, `restart`, "
            '`crash` (it exited and was started again) and `reinstall`; and starts that failed, by '
            'kind. Crashes are the line to watch.',
            [
                (
                    f'sum by (igni_desktop_trigger) (rate({SPAN_CALLS}{{{APP}, span_name="desktop backend start"}}[{RATE}])) * 3600',
                    '{{igni_desktop_trigger}}',
                ),
                (
                    f'sum by (error_type) (rate({SPAN_CALLS}{{{APP}, span_name="desktop backend start", status_code="STATUS_CODE_ERROR"}}[{RATE}])) * 3600',
                    'failed: {{error_type}}',
                ),
            ],
            overrides=[
                _color('crash', 'red'),
                {
                    'matcher': {'id': 'byRegexp', 'options': 'failed.*'},
                    'properties': [{'id': 'color', 'value': {'mode': 'fixed', 'fixedColor': 'dark-red'}}],
                },
            ],
        ),
        w=8,
    )
    g.add(
        traces_table(
            'Recent failed app traces',
            'The newest igni app spans that ended in error, with the rest of each trace through igni, '
            'igni server and the model. Open one to see where the time and the failure were.',
            '{ resource.service.name = "igni-app" && status = error }',
        ),
        w=24,
    )
    variables = _metrics_vars(
        query_var('host', 'Window', f'label_values({SPAN_CALLS}{{service_name="igni-app"}}, igni_app_host)'),
    ) + [datasource_var('traces', 'Traces', 'tempo')]
    return dashboard(
        'igni-otel-app',
        'igni · App sessions',
        "The igni app's window, desktop and web: time to first event, runs and failures, calls to igni, "
        'commands and approvals, page load, uncaught errors and desktop backend crashes.',
        g,
        variables,
    )


# ── Trace explorer ─────────────────────────────────────────────────────────


def trace_explorer() -> dict[str, Any]:
    g = Layout()
    g.add(
        text("""
Search every igni trace in Tempo. A trace starts where igni (or the igni app) started it and continues
through igni server, the decision model, the inference nodes, Fleet and extensions; each span's log
lines open from the trace view (**Logs for this span**), and a log line opens its trace. Pick a
*Service* and a *Slower than* threshold above, or write TraceQL in Explore. A trace id clicked here, on
any igni dashboard, on an exemplar or in a log line opens below.
"""),
        w=24,
        h=3,
    )
    g.add(
        trace_view(
            'The trace',
            'The trace whose id is in *Trace id* above: every span with its timing, attributes and status, '
            "and each span's log lines (**Logs for this span**). Clicking a trace id in any table, an "
            "exemplar on a latency graph or a log line's trace link fills it in.",
        ),
        w=24,
        h=14,
    )
    g.add(
        traces_table(
            'Traces',
            'The newest traces with a span from the selected service slower than the threshold above. '
            'Click a trace id to open it with its spans, attributes and log lines.',
            '{ resource.service.name =~ "$service" && duration > $min_duration }',
            limit=50,
        ),
        w=12,
        h=10,
    )
    g.add(
        traces_table(
            'Failed traces',
            'The newest traces with a span in error from the selected service: a 5xx, an exception, a '
            'failed tool call, a refused wake. The failing span is marked in the trace view.',
            '{ resource.service.name =~ "$service" && status = error }',
            limit=50,
        ),
        w=12,
        h=10,
    )
    g.add(
        service_map(
            'Service map',
            "Who calls whom, from the traces (the collector's service-graph connector): request rate and "
            'error share on every edge between igni, igni server, the decision model, inference nodes, '
            'Fleet and extensions.',
        ),
        w=12,
        h=12,
    )
    g.add(
        timeseries(
            'Calls and errors by service',
            'Server spans per second by service, and the ones in error, from the span metrics. The same '
            'numbers the service map draws, over time.',
            [
                (
                    f'sum by (service_name) (rate(traces_span_metrics_calls_total{{service_name=~"$service", span_kind="SPAN_KIND_SERVER", {ENV}}}[{RATE}]))',
                    '{{service_name}}',
                ),
                (
                    f'sum by (service_name) (rate(traces_span_metrics_calls_total{{service_name=~"$service", span_kind="SPAN_KIND_SERVER", status_code="STATUS_CODE_ERROR", {ENV}}}[{RATE}]))',
                    '{{service_name}} errors',
                ),
            ],
            unit='reqps',
            overrides=[
                {
                    'matcher': {'id': 'byRegexp', 'options': '.* errors'},
                    'properties': [{'id': 'custom.drawStyle', 'value': 'bars'}],
                }
            ],
        ),
        w=12,
        h=12,
    )
    g.add(
        traces_table(
            'Slowest model requests',
            'Model requests through igni server slower than the threshold, with the organisation, '
            'model and connection that served them. A slow one spends its time either in the '
            '`igni.upstream` span (the provider) or before it (queueing).',
            '{ resource.service.name = "igni-server" && span.gen_ai.request.model != nil && duration > $min_duration } '
            '| select(span.igni.org.id, span.gen_ai.request.model, span.igni.connection.id)',
        ),
        w=12,
        h=9,
    )
    g.add(
        traces_table(
            'Decisions and wakes',
            'Calls to the decision model and Fleet wakes slower than the threshold. Decision spans carry '
            'their queue, inference and load time; wake spans how the VM was woken and on which node.',
            '{ (resource.service.name = "igni-decisions" || name = "gateway.wake") && duration > $min_duration } '
            '| select(span.igni.decisions.outcome, span.igni.decisions.queue_time_s, span.igni.wake.how, span.igni.node.id)',
        ),
        w=12,
        h=9,
    )
    g.add(
        logs(
            'Log lines from the selected service',
            "The newest warning-and-up log lines of the selected service. Open a line's details for "
            'its trace id and the link to the trace.',
            '{service_name=~"$service"} | detected_level=~"(?i)warn|warning|error|critical|fatal"',
        ),
        w=24,
        h=10,
    )
    variables = [
        datasource_var('datasource', 'Metrics', 'prometheus'),
        ENV_VAR,
        datasource_var('traces', 'Traces', 'tempo'),
        datasource_var('logs', 'Logs', 'loki'),
        query_var(
            'service',
            'Service',
            f'label_values(traces_span_metrics_calls_total{{{ENV}}}, service_name)',
            all_value='.+',
        ),
        textbox_var('min_duration', 'Slower than', '500ms'),
        textbox_var('trace', 'Trace id', ''),
    ]
    return dashboard(
        'igni-otel-traces',
        'igni · Trace explorer',
        'Search igni traces in Tempo by service and duration, failed traces, the service map, the slowest '
        'model requests, decisions and wakes, and the log lines of each.',
        g,
        variables,
        time_from='now-1h',
    )


BUILDERS = {
    'igni-overview.json': overview,
    'igni-models-and-cost.json': models,
    'igni-agents-and-tools.json': agents,
    'igni-cloud-workspaces-and-fleet.json': fleet,
    'igni-extensions.json': extensions,
    'igni-artifacts.json': artifacts,
    'igni-app-sessions.json': app,
    'igni-trace-explorer.json': trace_explorer,
}


def rendered() -> dict[pathlib.Path, str]:
    """Every file this writes, with its content."""
    files: dict[pathlib.Path, str] = {}
    for name, build in BUILDERS.items():
        content = json.dumps(build(), indent=2, ensure_ascii=False) + '\n'
        files[DASHBOARDS / name] = content
        files[CHART_FILES / 'dashboards' / name] = content
    for rules in sorted(RULES.glob('*.yaml')):
        files[CHART_FILES / 'rules' / rules.name] = rules.read_text()
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--check', action='store_true', help='refuse to write; exit 1 when a committed file differs')
    args = parser.parse_args()
    files = rendered()
    expected_chart = {path for path in files if CHART_FILES in path.parents}
    stale = (
        sorted(p for p in CHART_FILES.rglob('*') if p.is_file() and p not in expected_chart)
        if CHART_FILES.exists()
        else []
    )
    if args.check:
        changed = [path for path, content in files.items() if not path.exists() or path.read_text() != content]
        if changed or stale:
            for path in changed + stale:
                print(f'stale: {path.relative_to(ROOT)}', file=sys.stderr)
            print('run: python tools/gen_observability.py', file=sys.stderr)
            return 1
        return 0
    for path, content in files.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    for path in stale:
        path.unlink()
    return 0


if __name__ == '__main__':
    sys.exit(main())
