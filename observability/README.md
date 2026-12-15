# igni in your own Grafana

Everything here is for **your** observability stack, not ours: igni sends
nothing to us, and these files only help you see what your deployment is
doing. Every igni component speaks OpenTelemetry (OTLP) to a collector you
name; this directory has the collector configuration, the Grafana dashboards,
the alert rules, and a ready local stack to run them in.

```
observability/
  collector/otel-collector.yaml   OTLP in (gRPC 4317, HTTP 4318) -> Tempo, Prometheus, Loki
  grafana/dashboards/*.json       seven dashboards (below)
  grafana/provisioning/           datasources linked to each other, and the dashboard folder
  prometheus/prometheus.yaml      scrapes the collector, loads the rules
  prometheus/rules/igni-otel.yaml alert rules
  prometheus/model-prices.example.yaml   your prices, for the spend panel
  tempo/, loki/                   single-process configurations for the local stack
  compose.yaml                    collector + Tempo + Prometheus + Loki + Grafana
  catalog.yaml                    every metric each component sends, as it sends it
```

Two ways to use it: **plug igni into the collector and Grafana you already
run**, or **run the bundled stack**. Either way, first point the components
at a collector.

## 1. Point every component at your collector

| Component | `service.name` | How |
|---|---|---|
| igni server | `igni-server` | `OTEL_EXPORTER_OTLP_ENDPOINT` in its environment; on Kubernetes the chart's `otel` block (`otel.endpoint`) — docs/observability.md §5 |
| Laya, the decision model | `igni-decisions` | the same variables; the chart's `otel` block sets both |
| igni | `igni` | `telemetry.otlp.endpoint` in managed settings, or `OTEL_EXPORTER_OTLP_ENDPOINT` (igni-core `docs/CONFIGURATION.md`, "OpenTelemetry") |
| the igni app's window | `igni-app` | exported through igni; nothing to set |
| Fleet gateway, node agents | `igni-gateway`, `igni-node-agent` | `[telemetry.otlp]` in their configuration, or `OTEL_EXPORTER_OTLP_ENDPOINT` (Fleet's "OpenTelemetry" page) |
| extensions | the extension id | the `otel` extra of igni-service / igni-extension, and `OTEL_EXPORTER_OTLP_ENDPOINT` |
| Artifacts, its embedder | `igni.artifacts` (its extension id), `igni-artifacts-embedder` | `OTEL_EXPORTER_OTLP_ENDPOINT` on both containers (Artifacts' `docs/opentelemetry.md`); the extension in igni reports through igni |

`http://<collector>:4318` for OTLP over HTTP (the default everywhere), or
`:4317` with `OTEL_EXPORTER_OTLP_PROTOCOL=grpc`. Add
`OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=prod` (or staging, …)
and every dashboard gets an **Environment** selector.

## 2a. Your own collector and Grafana

**Collector.** Copy three things from `collector/otel-collector.yaml` into
yours:

- the `transform/promote` processor, in your metrics pipelines: it puts
  `deployment.environment.name`, `igni.extension.id` and `igni.app.host` on
  every data point, which the Environment, Extension and Window selectors use;
- the `span_metrics`, `service_graph` and `signal_to_metrics` connectors, fed
  by your traces pipeline, with `delta_to_cumulative` before your Prometheus
  exporter: the igni app reports only spans, and these make its metrics (and
  every component's request and error rates, and Grafana's service map);
- a Prometheus exporter with `add_metric_suffixes: true` (the default), or
  `prometheus_remote_write` to Mimir or Prometheus with the same default. The
  dashboards query exactly the names it produces (§4).

Older collectors spell the components `spanmetrics`, `servicegraph`,
`signaltometrics`, `deltatocumulative`, `otlp` and `otlphttp`.

**Tempo** needs nothing special. **Loki** takes OTLP natively (`/otlp`); keep
`service.name` an index label (Loki's default) and allow structured metadata,
so a log line keeps its trace id.

**Grafana.** Import the seven JSON files (Dashboards › New › Import), or let
the Grafana sidecar import them from Kubernetes:

```bash
helm upgrade igni ./charts/igni -f my-values.yaml \
  --set grafanaDashboards.enabled=true \
  --set grafanaDashboards.labels.grafana_dashboard="1"     # what your sidecar selects on
  # --set grafanaDashboards.namespace=monitoring          # if the sidecar watches one namespace
  # --set grafanaDashboards.annotations.grafana_folder=igni
```

Each dashboard picks its Prometheus, Tempo and Loki datasources from
selectors at the top, so they work with whatever your datasources are called.
For the links between signals, set these on your datasources
(`grafana/provisioning/datasources/igni.yaml` has them):

- Prometheus: an exemplar link `trace_id` → your Tempo (a dot on a latency
  graph opens the trace of that request);
- Tempo: *Trace to logs* → your Loki, filtered by trace id; *Trace to
  metrics* → your Prometheus; *Service graph* → your Prometheus;
- Loki: a derived field on the structured-metadata label `trace_id` → your
  Tempo (a log line opens its trace).

**Alerts.** Load `prometheus/rules/igni-otel.yaml` as a rule file, or render it
as a PrometheusRule with `--set monitoring.otelRule.enabled=true`.

## 2b. The bundled stack

```bash
docker compose -f observability/compose.yaml up -d
open http://localhost:3000        # admin / admin, or GRAFANA_ADMIN_PASSWORD
```

Point the components at `http://<this host>:4318`. Every port binds to the
loopback interface; set `OBSERVABILITY_BIND=0.0.0.0` to take OTLP from other
machines, and put Grafana behind your own TLS and sign-in before you do.
Prometheus keeps 15 days, Tempo and Loki 7; the data is in Docker volumes.

**Sizing.** Measured on a local demo, not a deployment: about 1 GiB of memory
for the five containers together (Grafana ~326 MiB, Tempo ~379 MiB, Loki
~124 MiB, the collector ~103 MiB, Prometheus ~94 MiB) and well under one CPU
core, at about 5–10 requests a second and about 4,700 series. Traces take most
of the disk. For a small or medium deployment give it 2 vCPUs, 2–4 GB of
memory and 20–50 GB of disk; sample traces on a busy one (§7). Figures from a
real deployment will replace these.

The images are pinned:

| Image | |
|---|---|
| `otel/opentelemetry-collector-contrib:0.166.0` | the collector |
| `grafana/tempo:2.10.10` | the last Tempo line with the single-process configuration in `tempo/tempo.yaml` |
| `grafana/loki:3.7.11` | |
| `prom/prometheus:v3.16.0` | |
| `grafana/grafana:13.3.2` | update checks, news and usage reporting off |

**Air-gapped:** the offline release bundle carries this directory
(`observability/` beside `charts/`, under the signed MANIFEST); mirror the five
images above into your registry and change the `image:` lines.

**Try it without a deployment:** `make observability-demo` starts the stack
and sends made-up telemetry under every component's real metric names, so
every panel draws.

## 3. The dashboards

| Dashboard | It answers |
|---|---|
| **igni · Overview** | Is every component reporting, and which version? Are Postgres and Redis reachable? Any audit records lost? igni server's 5xx share, model traffic, connection errors, cloud workspaces awake, Laya's latency; every component's request and error rate; the busiest organisations and models; log volume and the newest errors |
| **igni · Models & cost** | Requests and tokens by model, organisation, connection and who asked; how much of the prompt the provider's cache served; estimated spend at your prices; time to last token, connection answer time, queueing for a slot; 429s and other errors per connection; usage budgets and refusals |
| **igni · Agents & tools** | Agent runs by outcome and duration; tokens igni used by direction (`input`, `output`, `cache_read`, `cache_write`) and its prompt-cache read share by model; tool calls by outcome; permission decisions (allow, deny) and the newest denied calls; Laya: time per route, where it goes (queue, inference, model load), outcomes, and the same calls as igni server relayed them |
| **igni · Cloud workspaces & Fleet** | VMs by state; wakes by how, their failures, refusals and busy replies; wake, ensure-running, suspend and connect times; snapshot sizes; layer builds; VMs killed by reason and connection re-authentications; node states, memory, room for new VMs, memory committed against the host reserve, memory pressure, balloon grows refused, CPU, load and disks (share used, free); the busiest VMs by CPU, memory, disk and network; the fullest workspace volumes, disk used by each VM and what the VMs hold per node; as igni server sees them: each organisation's workspace network, disk traffic, disk used and memory, traffic by kind of workspace, each node's CPUs in use against its CPUs, VMs and memory per node, each node's disks; the licence, erasures overdue, background jobs |
| **igni · Extensions** | Per extension: HTTP requests, 5xx share and latency; tool calls and their time; calls back to igni; outgoing HTTP; MCP requests; logs |
| **igni · Artifacts** | Whether the service and its embedder report; requests, 5xx share and request time; versions written and refused; people in documents; how long reading what is out of date takes; documents whole-tree runs fixed, by outcome; the model's answer time; document graph calls and errors; embedder time; new organisation databases; the slowest traces and the logs |
| **igni · App sessions** | The igni app's time to first event, run outcomes and length, calls to igni and their failures, commands and approvals, page load, uncaught errors, desktop backend starts and crashes, the newest failed traces |
| **igni · Trace explorer** | Traces by service and duration, failed traces, the service map, the slowest model requests, decisions and wakes, and each service's log lines |

Selectors: Environment everywhere; Organisation, Model, Connection and
Asked-by on Models & cost; igni instance, Agent and Tool on Agents & tools;
Node and Organisation on Fleet; Extension; Window (desktop, web); Service and
Slower-than on the Trace explorer. Organisations and model connections show by
name: igni server sends `igni_org_info` (one series per organisation, its id
and display name) and `igni_connection_info` (one per named connection called
in the last day), and the panels join them on `igni_org_id` and
`igni_connection_id`; one with no such series yet shows by its id. The
Organisation and Connection selectors list names and filter by id. These names
go only to your collector. People are never named: a person is a kind
(`person`, `app`, `space`).

**Links and Explore.** A trace id in any table, an exemplar on a latency graph
and a log line's trace link open the Trace explorer's own trace view, so a
Grafana Viewer can follow them. The service map's node menus are Grafana's own
links into Explore, which needs the Explore permission; Viewers do not have it
by default. Grant it to those who should use the menus.

The overview `charts/igni/files/dashboard.json` (`monitoring.dashboard`) is
the other path: it reads igni server's `/metrics` scrape and stays as it was.

**Estimated spend** multiplies tokens by `igni_model_price_per_million_tokens`
series you define (`prometheus/model-prices.example.yaml`); without them the
panel is empty, because igni does not know your prices.

## 4. Names in Prometheus

The collector's Prometheus exporter (and remote write) turns an OTLP metric
into a Prometheus name like this, and the dashboards use exactly these names:

- dots and other characters become `_`: `igni.org.id` → `igni_org_id`;
- the unit becomes a suffix unless the name has it already: `s` → `_seconds`,
  `ms` → `_milliseconds`, `By` → `_bytes`, `By/s` → `_bytes_per_second`
  (`igni.cloud.vm.network.io.rate` → `igni_cloud_vm_network_io_rate_bytes_per_second`);
  a unit in braces (`{token}`) adds nothing;
- a gauge in unit `1` gains `_ratio`: `igni.budget.utilization` →
  `igni_budget_utilization_ratio`, `igni.dependency.up` →
  `igni_dependency_up_ratio`, Fleet's `igni_node_load1` → `igni_node_load1_ratio`;
- a counter ends in `_total`: `igni.model.tokens` → `igni_model_tokens_total`;
- a histogram is `_bucket`, `_sum` and `_count` after all that:
  `igni.upstream.request.duration` → `igni_upstream_request_duration_seconds_bucket`;
- every series has `job` (`<service.namespace>/<service.name>`:
  `igni/igni-server`, or the extension id) and `instance`
  (`service.instance.id`); the other resource attributes are in `target_info`.

`catalog.yaml` lists every metric of every component with its instrument,
unit and attributes; `tools/gen_observability.py` derives each Prometheus
name from it, and a test refuses a dashboard or rule that queries anything
else. The derivation was checked against the pinned collector by sending every
catalog metric through it.

A Prometheus that receives OTLP itself (`--web.enable-otlp-receiver`) can
produce the same names with `otlp.translation_strategy:
UnderscoreEscapingWithSuffixes`, and promote the three attributes above with
`otlp.promote_resource_attributes`; this stack does not use that path, so
check the names with §6 if you do.

## 5. The alert rules

`prometheus/rules/igni-otel.yaml`; each has a `for:` window, a severity and a
description of what to do.

| Rule | Fires when |
|---|---|
| `IgniAuditWriteFailing` (critical) | an audit record could not be written |
| `IgniDependencyDown` (critical) | an igni server replica cannot reach Postgres or Redis for 5 minutes |
| `IgniServerSilent` (critical) | nothing from igni server for 15 minutes |
| `IgniServerErrors` | more than 3 5xx a minute on one route for 10 minutes |
| `IgniRetentionFailing`, `IgniRetentionNotRunning` | retention raising, or not done for two days |
| `IgniDbPoolExhausted`, `IgniClockSkew` | requests waiting out the database pool; a replica's clock over 1 s off |
| `IgniUpstreamRateLimited` | over 5% 429s from a model connection for 10 minutes |
| `IgniUpstreamFailing` (critical) | over 10% other errors or no answer from a connection for 10 minutes |
| `IgniBudgetNearlySpent` (info), `IgniBudgetRefusing` | a budget over 90% used; requests refused by a spent budget |
| `IgniDecisionsSlow`, `IgniDecisionsFailing` | Laya's p95 over 5 s, or over 10% non-200, for 10 minutes |
| `IgniVmWakesFailing` (critical) | over 5% of workspace wakes failing for 10 minutes |
| `IgniNodeWakeErrors`, `IgniNodeDead` (critical) | a node failing wakes (not for memory: that is `IgniNodeRefusingStarts`), or declared dead |
| `IgniNodeRefusingStarts`, `IgniCloudOutOfRoom` (critical) | a node refusing starts for memory; every node refusing while wakes wait for memory |
| `IgniNodeMemoryPressure`, `IgniNodeMemoryThrashing` (critical) | tasks waiting for memory over 10% of the time (PSI); every task stalled over 5% |
| `IgniNodeNearReserve`, `IgniNodeBelowReserve` (critical), `IgniNodeOvercommitted` | memory within half a reserve of the floor; below it; committed beyond what the node holds |
| `IgniBalloonGrowsRefused`, `IgniBalloonGrowsPartial` (info) | running workspaces refused memory; given only part |
| `IgniVmsKilledOom`, `IgniVmsKilled` | a VM killed for memory; VMs losing their processes without a suspend |
| `IgniWakesTurnedAway`, `IgniWakesWaiting` (info) | wakes told "busy, retry"; wakes waiting for memory for 15 minutes |
| `IgniQueueWaitLong`, `IgniQueueTimeouts`, `IgniOrgQueueBacklog` (info) | the p95 wait for memory over a minute; wakes giving up waiting for memory; an organisation's work 30 minutes behind its own limits |
| `IgniLayerBuildsFailing`, `IgniErasureOverdue`, `IgniLicenceOverBand` | a layer build failed; an erasure overdue for an hour; the licence band exceeded |
| `IgniDesktopBackendCrashing` (info) | more than 3 desktop backend crashes an hour across your people |
| `IgniArtifactsServerErrors`, `IgniArtifactsStalenessReadsSlow` | over 5% 5xx from Artifacts for 10 minutes; reading what is out of date over 20 s at the p95 for 15 minutes |
| `IgniArtifactsTreeRunsFailing`, `IgniArtifactsGraphUnreachable` (critical), `IgniArtifactsEmbedderSilent` | over 5 documents left failed by whole-tree runs in an hour; an organisation's Neo4j graph unreachable for 15 minutes; the embedder silent while the service reports |

The capacity rules' runbooks are in docs/observability.md §6, and
`prometheus/rules/tests/capacity.test.yaml` fires each and a near miss with
`promtool test rules` (`make observability-rules-test`).

Load this file **or** `charts/igni/files/alerts.yaml` (the `/metrics` scrape
path); the rules both have carry the same names.

## 6. Checking a stack

`tools/observability_check.py` runs every query of every igni dashboard through
a Grafana's API and prints one line per query (`data`, `empty`, or `error`
with the message). An error is a datasource not found or a query that does not
parse; `--require-data` also fails on empty ones.

```bash
python tools/observability_check.py --grafana http://localhost:3000 --from now-1h
```

## 7. Sampling

igni server, the decision model, igni and Fleet keep every trace by default
(`parentbased_always_on`). The connectors read spans, so sample only what goes
to Tempo, in a second traces pipeline, and keep the connectors on all of them:

```yaml
processors:
  probabilistic_sampler:
    sampling_percentage: 10      # a tenth of the traces, each kept whole
service:
  pipelines:
    traces:                      # every span, for the connectors
      receivers: [otlp]
      processors: [memory_limiter, batch]
      exporters: [span_metrics, service_graph, signal_to_metrics]
    traces/tempo:                # the sampled traces, for Tempo
      receivers: [otlp]
      processors: [memory_limiter, probabilistic_sampler, batch]
      exporters: [otlp_grpc/tempo]
```

Sampling in the components (`OTEL_TRACES_SAMPLER=parentbased_traceidratio`)
also scales down the request rates, the service map and the App sessions
numbers. Metrics a component records itself are not affected.

## Things to know

- **The extension tool time** is drawn as a mean per tool, from the
  histogram's sum and count.
- **Extensions' HTTP metrics** are OpenTelemetry's older names
  (`http.server.duration`, in ms) unless the extension sets
  `OTEL_SEMCONV_STABILITY_OPT_IN=http`; the panels read either.
- **The cloud gauges** igni server reports come from the replica that got the
  Fleet gateway's newest snapshot; the dashboards take the maximum across
  replicas. Cloud workspaces & Fleet shows them in their own row, "Workspaces
  and nodes as igni server sees them", beside the node agents' per-VM panels:
  igni server's view is per organisation and kind of workspace (never per
  person) and arrives without the node agents exporting; the node agents' is per
  VM and node. Each panel's description names its source.
- **igni's prompt-cache read share** counts each provider's way: a model that
  reports `cache_write` (Claude, whose `input` leaves the cache out) is
  `cache_read / (input + cache_read + cache_write)`; any other model
  (OpenAI-compatible, Gemini, whose `input` holds its cache reads) is
  `cache_read / input`. igni before 1.0.19 reports only
  `input` and `output`, and the share then reads 0.
- **The app's numbers** exist only where the connectors run: without
  `span_metrics` and `signal_to_metrics`, the App sessions dashboard is empty
  while the traces are in Tempo.
- **Each component's release** decides what it sends: Fleet's OTLP, and the
  VM traffic and node CPU igni server reports, need Fleet 0.1.14 or
  later; logs, the app's spans and extension telemetry need igni 1.0.19 or later.
  docs/observability.md §6, "What each component needs", has the table. A
  component that does not send yet leaves its panels empty.
