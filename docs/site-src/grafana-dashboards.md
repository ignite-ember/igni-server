Every igni component — igni server, Laya (the decision model), igni and the igni app, Fleet's gateway and node agents, and every extension — sends traces, metrics and logs over OpenTelemetry to a collector you name, and to nothing else. The server repository's `observability/` directory turns that into something to look at in your own Grafana: a collector configuration, seven dashboards, alert rules, and a compose stack that runs all of it. Nothing in it reaches us; it is for you to see your deployment as clearly as we cannot.

## Point the components at a collector

Set `OTEL_EXPORTER_OTLP_ENDPOINT=http://<collector>:4318` for each component: on Kubernetes, the chart's `otel.endpoint` covers igni server and Laya at once; igni takes `telemetry.otlp.endpoint` in its managed settings (the igni app's window exports through it); Fleet takes `[telemetry.otlp]` in its configuration; extensions take the variable through the SDK's `otel` extra. Add `OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=prod` and every dashboard gains an environment selector.

## The dashboards

| Dashboard | It answers |
|---|---|
| igni · Overview | Is every component reporting, and which version? Postgres and Redis, audit records lost, igni server's 5xx share, model traffic and connection errors, cloud workspaces awake, Laya's latency; every component's request and error rate; the busiest organisations and models; the newest errors in the logs |
| igni · Models & cost | Requests and tokens by model, organisation, connection and who asked; the prompt cache's share; estimated spend at your prices; time to last token, connection latency, queueing; 429s and errors per connection; usage budgets |
| igni · Agents & tools | Agent runs and their duration, tokens igni used (input, output, cache read and write) and its prompt-cache read share, tool calls by outcome, permission decisions and the newest denials, and Laya: its time, where it goes, its outcomes |
| igni · Cloud workspaces & Fleet | VMs by state; wakes, their failures and times; suspends, snapshots, layer builds; VMs killed by reason and connection re-authentications; node states, memory (committed against the host reserve, pressure, balloon grows refused), CPU, load and disks; per-VM CPU, memory, disk traffic and network, and each VM's disk used against its size; as igni server sees them, each organisation's workspace network, disk traffic, disk used and memory, each node's CPUs in use against its CPUs and its disks; the licence and overdue erasures |
| igni · Extensions | Each extension's HTTP requests, errors and latency, tool calls, calls back to igni, MCP requests and logs |
| igni · Artifacts | The Artifacts module: requests and errors, versions written, what is out of date and how whole-tree runs go, the document graph, the embedder, its traces and logs |
| igni · App sessions | The igni app's time to first event, run failures, calls to igni, page load, uncaught errors and desktop backend crashes |
| igni · Trace explorer | Traces by service and duration, failed traces, the service map, and each trace's log lines |

A latency point opens the trace of that request, a trace opens its log lines, and a log line opens its trace. Organisations and model connections appear by name: igni server sends each organisation's display name beside its id (`igni_org_info`), and each named connection's that was called in the last day (`igni_connection_info`); one without a name yet appears by its id. These names go only to your collector. People are never named: a person is a kind (`person`, `app`, `space`).

A trace id on any dashboard, an exemplar and a log line's trace link open the Trace explorer's own trace view, which a Grafana Viewer can use. The service map's node menus (request rate, failed requests, the node's traces) are Grafana's own links into Explore, which needs the Explore permission; Viewers do not have it by default, so grant it to the people who should use those menus.

## One trace across the components

A turn is one trace from the igni app's window to the tools it ran: the window's spans are exported by igni, igni carries the trace to igni server on every request, igni server carries it on to the model connection, the inference node and the decision model, a tool call carries it to the extension's MCP server in the request's `_meta`, and Fleet's gateway passes the trace it is sent on to the node agent. Each component has to export to the same collector for the trace to be whole.

## What each component needs

| Component | Sends | Release |
|---|---|---|
| igni server | traces | 0.7.0 to 0.13.0 |
| igni server | metrics, logs, organisation and connection names, the cloud gauges | 0.14.0 and later |
| igni | traces and metrics of runs, model calls and tool calls | 1.0.18 and earlier, with its `otel` extra |
| igni | logs, the igni app window's spans, the extension hand-off | 1.0.19 and later |
| Laya, the decision model | spans, metrics and logs | an image with igni-core 1.0.19 or later, as 0.15.0's is |
| The igni app | the window's spans | 1.0.19 and later, with igni 1.0.19 or later |
| Fleet gateway and node agents | traces and metrics; each VM's traffic and each node's CPU, to igni server | 0.1.14 and later |
| Fleet gateway and node agents | the queue: who waits for room, how long, and what was admitted, timeouts and deferred jobs (Cloud workspaces & Fleet) | 0.1.17 and later |
| Extensions | traces, metrics and logs | igni-service and igni-extension 0.3.0 and later, with the `otel` extra |
| Artifacts and its embedder | traces, metrics and logs (Artifacts) | 0.1.8 and later |

A component that does not send yet leaves its panels empty and breaks nothing else. With an older Fleet, Cloud workspaces & Fleet shows only the VM counts igni server reports.

Cloud workspaces & Fleet has two views of the same workspaces: the node agents' own, per VM and node, and in the row "Workspaces and nodes as igni server sees them" the figures igni server reads from Fleet for the portal's Cloud page, per organisation and kind of workspace and per node. igni server's view needs no node agent exporting to your collector; each panel's description says which it reads. On Agents & tools, igni's prompt-cache read share counts each provider's way: a Claude model (which reports cache writes and leaves the cache out of its input) as cache reads over input plus cache reads and writes, an OpenAI-compatible or Gemini model as cache reads over input.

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

It keeps metrics 15 days, and traces and logs 7 days. Measured on a local demo, not a deployment, at about 5–10 requests a second and about 4,700 series, the five containers used about 1 GiB of memory together and well under one CPU core:

| Container | Memory |
|---|---|
| Grafana | ~326 MiB |
| Tempo | ~379 MiB |
| Loki | ~124 MiB |
| The collector | ~103 MiB |
| Prometheus | ~94 MiB |

Traces take most of the disk. For a small or medium deployment, give the stack 2 vCPUs, 2–4 GB of memory and 20–50 GB of disk; a busy one should sample its traces. Figures from a real deployment will replace these.

## Sampling

igni server, Laya, igni and Fleet keep every trace by default (`parentbased_always_on`). The request rates, the service map and the igni app's numbers are made from spans, so sample in the collector, on what goes to Tempo only: a second traces pipeline with a `probabilistic_sampler` that exports to Tempo, beside the one that feeds the connectors (`observability/README.md`, "Sampling"). Sampling in the components (`OTEL_TRACES_SAMPLER`) scales those numbers down too.

## Alerts

`observability/prometheus/rules/igni-otel.yaml`, or `--set monitoring.otelRule.enabled=true` for a PrometheusRule: a model connection rate-limiting or failing, Laya slow or failing, workspace wakes failing, a node short of memory or dead, a budget nearly spent or refusing, a layer build failing, an erasure overdue, the licence band exceeded, and igni server's own audit, dependency, retention, pool and clock rules. Load it or the chart's `/metrics` rules (`monitoring.prometheusRule`), by how igni server's numbers reach Prometheus; the rules both have carry the same names.

## Your prices

The spend panel multiplies tokens by `igni_model_price_per_million_tokens`, which you define as Prometheus recording rules, one per model and token type (`observability/prometheus/model-prices.example.yaml`). igni does not know what you pay, so without them the panel is empty.
