Every igni component — igni server, Laya (the decision model), igni and the igni app, Fleet's gateway and node agents, and every extension — sends traces, metrics and logs over OpenTelemetry to a collector you name, and to nothing else. The server repository's `observability/` directory turns that into something to look at in your own Grafana: a collector configuration, seven dashboards, alert rules, and a compose stack that runs all of it. Nothing in it reaches us; it is for you to see your deployment as clearly as we cannot.

## Point the components at a collector

Set `OTEL_EXPORTER_OTLP_ENDPOINT=http://<collector>:4318` for each component: on Kubernetes, the chart's `otel.endpoint` covers igni server and Laya at once; igni takes `telemetry.otlp.endpoint` in its managed settings (the igni app's window exports through it); Fleet takes `[telemetry.otlp]` in its configuration; extensions take the variable through the SDK's `otel` extra. Add `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=prod` and every dashboard gains an environment selector.

## The dashboards

| Dashboard | It answers |
|---|---|
| igni · Overview | Is every component reporting, and which version? Postgres and Redis, audit records lost, igni server's 5xx share, model traffic and connection errors, cloud workspaces awake, Laya's latency; every component's request and error rate; the busiest organisations and models; the newest errors in the logs |
| igni · Models & cost | Requests and tokens by model, organisation, connection and who asked; the prompt cache's share; estimated spend at your prices; time to last token, connection latency, queueing; 429s and errors per connection; usage budgets |
| igni · Agents & tools | Agent runs and their duration, tool calls by outcome, permission decisions and the newest denials, and Laya: its time, where it goes, its outcomes |
| igni · Cloud workspaces & Fleet | VMs by state; wakes, their failures and times; suspends, snapshots, layer builds; node states, memory, CPU and load; per-VM CPU, memory, disk and network; the licence and overdue erasures |
| igni · Extensions | Each extension's HTTP requests, errors and latency, tool calls, calls back to igni, MCP requests and logs |
| igni · App sessions | The igni app's time to first event, run failures, calls to igni, page load, uncaught errors and desktop backend crashes |
| igni · Trace explorer | Traces by service and duration, failed traces, the service map, and each trace's log lines |

A latency point opens the trace of that request, a trace opens its log lines, and a log line opens its trace. Organisations appear by name: igni server sends each organisation's display name beside its id (`igni_org_info`), and an organisation without one yet appears by its id. People are never named.

## In your own Grafana

Import `observability/grafana/dashboards/*.json`, or let the Grafana sidecar import them from the chart:

```bash
helm upgrade igni ./charts/igni -f my-values.yaml \
  --set grafanaDashboards.enabled=true \
  --set grafanaDashboards.labels.grafana_dashboard="1"
```

Each dashboard picks its Prometheus, Tempo and Loki datasources from selectors at the top. Your collector needs what `observability/collector/otel-collector.yaml` adds to a plain one: a `transform/promote` processor (the environment, extension and app-window labels) and three connectors that make metrics from traces (`span_metrics`, `service_graph`, `signal_to_metrics`), because the igni app reports spans only. Export metrics through the collector's Prometheus exporter or remote write with its default suffixes; the dashboards use exactly the names it produces (`igni.model.tokens` becomes `igni_model_tokens_total`, `igni.budget.utilization` becomes `igni_budget_utilization_ratio`). `observability/README.md` lists the rules and every name.

## The bundled stack

```bash
docker compose -f observability/compose.yaml up -d
```

A collector, Tempo, Prometheus, Loki and Grafana (on `http://localhost:3000`), with pinned images, ports on the loopback interface, and Grafana's update checks and usage reporting off. After one pull it needs no internet; the offline release bundle carries `observability/` beside the chart, and the five images are listed in its README for your registry.

## Alerts

`observability/prometheus/rules/igni-otel.yaml`, or `--set monitoring.otelRule.enabled=true` for a PrometheusRule: a model connection rate-limiting or failing, Laya slow or failing, workspace wakes failing, a node short of memory or dead, a budget nearly spent or refusing, a layer build failing, an erasure overdue, the licence band exceeded, and igni server's own audit, dependency, retention, pool and clock rules. Load it or the chart's `/metrics` rules (`monitoring.prometheusRule`), by how igni server's numbers reach Prometheus; the rules both have carry the same names.

## Your prices

The spend panel multiplies tokens by `igni_model_price_per_million_tokens`, which you define as Prometheus recording rules, one per model and token type (`observability/prometheus/model-prices.example.yaml`). igni does not know what you pay, so without them the panel is empty.
