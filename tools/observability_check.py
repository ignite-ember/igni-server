"""Run every query of every igni dashboard through a Grafana and say what each panel got.

    python tools/observability_check.py [--grafana http://localhost:3000] [--user admin --password admin]
                                        [--from now-1h] [--require-data] [--json out.json]

For each dashboard tagged `igni-otel`, each panel's queries go through
Grafana's `/api/ds/query`, the way the panel would send them, with every
template variable at "All" (or what `--var name=value` says; the Trace
explorer's *Trace id* is the newest trace Tempo holds). A query that
errors (a datasource not found, a PromQL, TraceQL or LogQL parse error) fails
the run; with `--require-data`, so does a query that parses and finds nothing.
The service map is drawn by the browser from Prometheus, so its series are
checked directly.

The report is one line per query: the dashboard, the panel, the query's ref
and `data` (with the number of series), `empty`, or `error` and the message.
"""

from __future__ import annotations

import argparse
import base64
import json
import re
import sys
from typing import Any
import urllib.error
import urllib.request

DEFAULTS = {'min_duration': '500ms'}
SERVICE_MAP_SERIES = 'traces_service_graph_request_total'


class Grafana:
    """Grafana's HTTP API, with basic authentication."""

    def __init__(self, url: str, user: str, password: str) -> None:
        self.url = url.rstrip('/')
        token = base64.b64encode(f'{user}:{password}'.encode()).decode()
        self.headers = {'Authorization': f'Basic {token}', 'Content-Type': 'application/json'}

    def get(self, path: str) -> Any:
        request = urllib.request.Request(self.url + path, headers=self.headers)
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)

    def post(self, path: str, body: dict[str, Any]) -> tuple[int, Any]:
        request = urllib.request.Request(self.url + path, data=json.dumps(body).encode(), headers=self.headers)
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            payload = error.read().decode(errors='replace')
            try:
                return error.code, json.loads(payload)
            except json.JSONDecodeError:
                return error.code, {'message': payload}


def panels(dashboard: dict[str, Any]) -> list[dict[str, Any]]:
    found = []
    for panel in dashboard.get('panels', []):
        if panel.get('type') == 'row':
            found += panel.get('panels', [])
        else:
            found.append(panel)
    return [p for p in found if p.get('targets')]


def variable_values(dashboard: dict[str, Any], chosen: dict[str, str]) -> dict[str, str]:
    """Each variable's value: what was chosen, else "All" as the dashboard defines it, else its default."""
    values = dict(DEFAULTS)
    for variable in dashboard.get('templating', {}).get('list', []):
        if variable.get('includeAll'):
            values[variable['name']] = variable.get('allValue') or '.*'
        elif variable.get('type') == 'textbox':
            values[variable['name']] = variable.get('query', '')
    return values | chosen


def substitute(text: str, values: dict[str, str]) -> str:
    def replace(match: re.Match[str]) -> str:
        name = match.group(1) or match.group(2)
        if name.startswith('__') or name not in values:
            return match.group(0)
        return values[name]

    return re.sub(r'\$\{(\w+)(?::\w+)?\}|\$(\w+)', replace, text)


def series_count(frames: list[dict[str, Any]]) -> int:
    count = 0
    for frame in frames:
        values = frame.get('data', {}).get('values', [])
        if len(values) > 1 and any(v is not None for column in values[1:] for v in column):
            count += 1
        elif len(values) == 1 and values[0]:
            count += 1
    return count


def newest_trace(grafana: Grafana, tempo: str, time_from: str) -> str:
    """The id of the newest trace Tempo holds, for the trace panel; empty when it holds none."""
    query = {'refId': 'A', 'datasource': {'uid': tempo, 'type': 'tempo'}, 'queryType': 'traceql', 'query': '{}'}
    _status, body = grafana.post('/api/ds/query', {'from': time_from, 'to': 'now', 'queries': [query | {'limit': 1}]})
    for frame in body.get('results', {}).get('A', {}).get('frames', []):
        names = [field['name'] for field in frame.get('schema', {}).get('fields', [])]
        values = frame.get('data', {}).get('values', [])
        if 'traceID' in names and values and values[names.index('traceID')]:
            return str(values[names.index('traceID')][0])
    return ''


def check(grafana: Grafana, time_from: str, values: dict[str, str]) -> list[dict[str, Any]]:
    by_type: dict[str, str] = {}
    for source in grafana.get('/api/datasources'):
        if source.get('isDefault') or source['type'] not in by_type:
            by_type[source['type']] = source['uid']
    if 'trace' not in values and 'tempo' in by_type:
        values = values | {'trace': newest_trace(grafana, by_type['tempo'], time_from)}
    results = []
    for hit in grafana.get('/api/search?tag=igni-otel&type=dash-db'):
        dashboard = grafana.get(f'/api/dashboards/uid/{hit["uid"]}')['dashboard']
        resolved = variable_values(dashboard, values)
        for panel in panels(dashboard):
            for target in panel['targets']:
                kind = (target.get('datasource') or panel.get('datasource') or {}).get('type', 'prometheus')
                row = {'dashboard': dashboard['title'], 'panel': panel['title'], 'ref': target.get('refId', 'A')}
                if kind not in by_type:
                    results.append(row | {'status': 'error', 'detail': f'no {kind} datasource in this Grafana'})
                    continue
                ref = target.get('refId', 'A')
                if target.get('queryType') == 'serviceMap':
                    ref = 'A'
                    status, body = grafana.post(
                        '/api/ds/query',
                        {
                            'from': time_from,
                            'to': 'now',
                            'queries': [
                                {
                                    'refId': 'A',
                                    'datasource': {'uid': by_type['prometheus']},
                                    'expr': SERVICE_MAP_SERIES,
                                    'instant': True,
                                }
                            ],
                        },
                    )
                else:
                    query = json.loads(substitute(json.dumps(target), resolved))
                    query['datasource'] = {'uid': by_type[kind], 'type': kind}
                    if kind == 'tempo' and re.fullmatch(r'[0-9a-fA-F]+', str(query.get('query', '')).strip()):
                        # A trace id: the browser's Tempo datasource sends it as a lookup, not a search.
                        query['queryType'] = 'traceId'
                    query.setdefault('intervalMs', 15000)
                    query.setdefault('maxDataPoints', 500)
                    status, body = grafana.post('/api/ds/query', {'from': time_from, 'to': 'now', 'queries': [query]})
                answer = body.get('results', {}).get(ref, {})
                error = answer.get('error') or (body.get('message') if status >= 400 else None)
                if error:
                    results.append(row | {'status': 'error', 'detail': str(error)[:300]})
                    continue
                count = series_count(answer.get('frames', []))
                results.append(row | {'status': 'data' if count else 'empty', 'detail': f'{count} series'})
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--grafana', default='http://localhost:3000')
    parser.add_argument('--user', default='admin')
    parser.add_argument('--password', default='admin')
    parser.add_argument('--from', dest='time_from', default='now-1h')
    parser.add_argument('--var', action='append', default=[], help='name=value for a template variable')
    parser.add_argument('--require-data', action='store_true', help='fail on a query that finds nothing')
    parser.add_argument('--json', help='also write the results here')
    args = parser.parse_args()
    values = dict(item.split('=', 1) for item in args.var)
    results = check(Grafana(args.grafana, args.user, args.password), args.time_from, values)
    for row in results:
        print(f'{row["status"]:5}  {row["dashboard"]} / {row["panel"]} [{row["ref"]}]  {row["detail"]}')
    totals = {status: sum(1 for r in results if r['status'] == status) for status in ('data', 'empty', 'error')}
    print(f'\n{len(results)} queries: {totals["data"]} with data, {totals["empty"]} empty, {totals["error"]} errors')
    if args.json:
        with open(args.json, 'w') as handle:
            json.dump(results, handle, indent=2)
    return 1 if totals['error'] or (args.require_data and totals['empty']) else 0


if __name__ == '__main__':
    sys.exit(main())
