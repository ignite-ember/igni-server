# Seeing what your deployment is doing

Everything here runs inside your infrastructure and sends nothing
anywhere you have not named. There is no telemetry to us, no online licence
check and no phone-home — asserted by `tests/test_nothing_phones_home.py`,
not by this sentence. The one exporter, OpenTelemetry (§5) — traces, metrics
and logs, from igni server, its decision model and igni — sends to your
collector, has no default, and is off until you name one.

That has a consequence worth stating plainly: **we cannot see your
deployment, so we cannot tell you it is broken.** What we can do is emit
the numbers, publish the rules we would alert on, and make the logs
machine-readable. The rest is yours, which is the trade you made when you
chose to self-host.

Six things to wire up, in the order they pay off.

## 1. Logs, as JSON

```bash
LOG_FORMAT=json
```

The default is for a person reading `docker logs`:

```
2026-09-02 14:31:02.881 | WARNING:app.security.startup_checks:No SMTP relay…
```

Unambiguous to a human, and one long string to Loki, OpenSearch or
CloudWatch. `LOG_FORMAT=json` emits the same records as objects:

```json
{"ts":"2026-09-02T14:31:02.881Z","level":"WARNING","logger":"app.security.startup_checks","message":"No SMTP relay…"}
```

Fields: `ts` (UTC, ISO 8601, milliseconds), `level`, `logger`, `message`,
plus `exception` when there is a traceback.

The field list is fixed. Nothing a caller attaches with `extra=` reaches
the output, which is deliberate: that would be an open channel for
whatever somebody logged in a hurry.

**One thing to know before you ship these anywhere.** With
`LOG_SIGN_IN_CODES=true` and no mail relay, sign-in and password-reset
codes are written to the application log. It is off by default and meant
for first setup only; while it is on, the server warns at startup, in
the same line as every code it writes, and to super admins as a banner
in the portal (`GET /v1/portal/deployment/notices`, which carries every
startup warning). Anybody who can read those logs
can sign in as anybody, so either keep it off, or treat the log stream as
credential material and scope access to it accordingly. With it off, the
log records that a code was issued and not delivered, never the code.

## 2. Metrics

```bash
METRICS_TOKEN=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')
```

`GET /metrics`, Prometheus text format, on the same port as the API.
**Empty token means the endpoint answers 404** — it is not published
unauthenticated, because the exposition names every route template in the
product and the version each replica is running.

```yaml
scrape_configs:
  - job_name: igni
    authorization:
      credentials: <METRICS_TOKEN>
    static_configs:
      - targets: ['igni-api:7777']
```

On Kubernetes with the Prometheus Operator, the chart renders the
`ServiceMonitor` for you:

```bash
helm upgrade igni ./charts/igni -f my-values.yaml \
  --set monitoring.serviceMonitor.enabled=true \
  --set secrets.metricsToken="$METRICS_TOKEN"
```

What is exposed, and why each one is there:

| Metric | Question it answers |
|---|---|
| `igni_audit_write_failures_total` | Did a privileged action happen with no record of it? The recorder fails open on purpose, so this is the only thing that would notice |
| `igni_audit_events_written_total` | The denominator. Zero failures reads the same on a healthy deployment and on one where the middleware stopped firing |
| `igni_dependency_up` | Can the API reach Postgres and Redis? From the same check `/ready` uses |
| `igni_server_errors_total` | 5xx by route template. Always a bug or an outage; client mistakes are 4xx and are not counted here |
| `igni_http_requests_total` | Traffic by method, route template and status class |
| `igni_http_request_duration_seconds` | Latency by route. Buckets run to 120s, because a chat completion is not a page load |
| `igni_retention_last_success_timestamp_seconds` | When retention last completed. `0` means never |
| `igni_retention_failures_total` | Retention rounds that raised — running, but not pruning |
| `igni_chat_leases_total` | Model requests given a slot, by the serving connection's `scope`: `organization` (one of the organisation's own connections, added in the portal), or `shared` (a backend the operator defined outside the portal: the static file or a self-registered node). An organisation's own capacity running dry shows as its traffic moving to `shared` |
| `igni_build_info` | Always 1; the `version` label catches a stuck rollout |

**No label carries an identifier.** Routes are templates
(`/v1/portal/groups/{group_id}`), never paths, and there is no user, org
or email label anywhere. That is a deliberate constraint with a test
behind it: a label value is a time series kept forever in a system that
may be shared across your teams, so an identifier there is both a
privacy problem and unbounded cardinality.

Per-organisation, per-model and per-connection numbers are not on
`/metrics`, for that reason; they go to your OpenTelemetry collector (§5),
which you point at your own Prometheus or Mimir, and per-person numbers are
the portal's usage API, behind Home's usage tab. `GET
/v1/portal/usage?days=30&scope=personal|team` answers tokens and requests
over the window, and `GET /v1/portal/usage/models?days=30&scope=personal|team&limit=10`
the most-used models, busiest first (`days` 1–365, `limit` 1–50). `team` is
the whole organisation and needs an org admin (403 otherwise);
`personal`, the default, is the caller's own.

## 3. Alerts

`charts/igni/files/alerts.yaml` — seven Prometheus rules, each with a
`for:` window, a severity, and a description that says what to do rather
than restating its own expression. Load it as a rule file, or let the
chart render it:

```bash
helm upgrade igni ./charts/igni -f my-values.yaml \
  --set monitoring.prometheusRule.enabled=true
```

The one to wire into whatever wakes somebody up is
**`IgniAuditWriteFailing`**. It fires on a single occurrence, because one
lost audit record is one privileged action with no evidence it happened.

`charts/igni/files/dashboard.json` is an eight-panel Grafana overview of `/metrics`,
generated from the metric definitions by `tools/gen_dashboard.py` and
checked by a test that every expression names a metric the application
actually emits. Import it, or render the ConfigMap for the Grafana
sidecar:

```bash
helm upgrade igni ./charts/igni -f my-values.yaml \
  --set monitoring.dashboard.enabled=true
```

## 4. The audit trail, into your SIEM

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" \
  "https://igni.example.com/v1/portal/audit-events/export?since=2026-09-01T00:00:00Z"
```

JSON Lines, one event per line, **oldest first**, up to 50 000 rows a
call. Store the last `occurred_at` you ingested and pass it as `since` to
resume; the boundary is inclusive, so you may re-read one row rather than
skip one. A duplicate is harmless — every event has a stable id — and a
gap in an audit trail is the thing the table exists not to have.

If you get exactly `limit` lines there are probably more, so keep going
until a call returns fewer.

Admin-only, scoped to the caller's organisation from the token, and the
export **is itself audited**: pulling a copy of the audit trail is a
privileged read, and the record of it answers "who took a copy". The
record holds the row count, never the rows.

For interactive review rather than ingestion, `GET
/v1/portal/audit-events` pages the same events newest-first with filters
for actor, target and outcome. `outcome=denied` is the one worth reading
weekly.

## 5. OpenTelemetry: traces, metrics and logs, to your collector

For your own Grafana: every request, model call, connection, budget and
decision, as traces, metrics and logs your Tempo, Prometheus (or Mimir)
and Loki read, through your OpenTelemetry collector. Off by default, and
there is **no default endpoint**: with `OTEL_EXPORTER_OTLP_ENDPOINT` unset no
provider is built and nothing is exported. Name your collector to turn it on:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector.observability:4318   # base URL
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf      # or grpc (then the gRPC address, :4317)
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer%20<token>   # optional, URL-encoded
OTEL_SERVICE_NAME=igni-server                  # the default
OTEL_RESOURCE_ATTRIBUTES=deployment.environment.name=prod   # optional
```

| Variable | Default | |
|---|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | empty | The collector's base URL; `/v1/traces`, `/v1/metrics` and `/v1/logs` are appended for `http/protobuf`. `http://` or `https://`, or nothing is exported and the server warns. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` | Or `grpc`. |
| `OTEL_EXPORTER_OTLP_HEADERS` | empty | `key=value,key2=value2`, values URL-encoded: the collector's authentication. |
| `OTEL_SERVICE_NAME` | `igni-server` | |
| `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` | `otlp` | `none` turns that signal off and leaves the others on. |
| `OTEL_METRIC_EXPORT_INTERVAL` | `60000` | Milliseconds between metric exports (at least 1000). |
| `OTEL_RESOURCE_ATTRIBUTES` | empty | Added to every span, metric and log record; a `deployment.environment.name` here wins over `APP_ENV`. |
| `OTEL_EXPORTER_OTLP_CERTIFICATE`, `…_CLIENT_KEY`, `…_CLIENT_CERTIFICATE`, `…_COMPRESSION`, `…_TIMEOUT` | — | Read by the exporters themselves, as the OpenTelemetry specification says. |
| `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG` | `parentbased_always_on` | Read by the OpenTelemetry SDK: which traces are kept ("Sampling and volume" below). |

These variables are the only source: not the `.env` file the other settings
read, not the database, not an admin screen. Where the API runs is the
operator's network, so the collector is too; there is no allow-list on the
server side, and an egress policy that keeps the API inside your network keeps
its telemetry there. On Kubernetes, the chart's `otel` block sets all of this
for the API and the decision model at once (`charts/igni/README.md`).

### Who reports it

Every span, metric and log record carries the same resource:
`service.name` (`igni-server`; the decision model `igni-decisions`; igni
itself `igni`, and the igni app's window `igni-app`), `service.namespace`
(`igni`), `service.version`, `service.instance.id` (the pod or host name),
and `deployment.environment.name` — `APP_ENV` unless
`OTEL_RESOURCE_ATTRIBUTES` names one — also as `deployment.environment`,
the name many dashboards still filter on.

### Traces

| Span | From | Carries |
|---|---|---|
| A request | FastAPI | Method, route template (`/v1/portal/groups/{group_id}`), status, duration. An incoming `traceparent` is accepted, so a turn the igni client traced continues here. On a model request: `igni.org.id`, `igni.producer.kind` (`person`, `app`, `space`), `igni.producer.id` (an id, never an address), `igni.app.id`, `gen_ai.request.model`, `igni.connection.id` / `.kind` / `.scope`, `igni.api` (`chat`, `messages`), `igni.stream`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`. On a relayed decision: `igni.decisions.route`, `igni.decisions.attempts`, the organisation and producer |
| A call to a model connection | igni server | `igni.upstream <kind>`: the connection's id, kind and scope, the model, `http.response.status_code`, and `error.type` (the status, or the failure's class) when it went wrong. It ends when the connection answers with a status |
| An outgoing call | httpx | Method, host, status, duration — to an inference node, a module, an identity provider, the decision model. It carries `traceparent` on, so the trace continues there |
| A SQL statement | SQLAlchemy | The parameterised statement (`… WHERE id = $1`) and the database; bound values are not recorded. A long poll (the Fleet gateway's `GET /v1/platform/producers?wait=…`, `/v1/platform/revocations`, a service's `GET /v1/revocations`) traces only its first read: the once-a-second rechecks while nothing changes are not exported, and the request's span carries `igni.long_poll.rechecks`, how many there were |

`/metrics`, `/health`, `/ready` and `/version` are not traced.

### Metrics

Every `/metrics` series goes over OTLP too, read from the same registry at
each export, under its OpenTelemetry name; `/metrics` itself is unchanged:

| `/metrics` | OTLP | Attributes |
|---|---|---|
| `igni_audit_write_failures_total` | `igni.audit.write_failures` | |
| `igni_audit_events_written_total` | `igni.audit.events_written` | |
| `igni_retention_failures_total` | `igni.retention.failures` | |
| `igni_retention_last_success_timestamp_seconds` | `igni.retention.last_success` (s) | |
| `igni_dependency_up` | `igni.dependency.up` | `igni.dependency.name` |
| `igni_clock_skew_seconds` | `igni.clock.skew` (s) | |
| `igni_db_pool_timeouts_total` | `db.client.connection.timeouts` | `db.client.connection.pool.name` |
| `igni_db_pool_connections_in_use` | `db.client.connection.count` | `db.client.connection.pool.name`, `db.client.connection.state` = `used` |
| `igni_db_pool_capacity` | `db.client.connection.max` | `db.client.connection.pool.name` |
| `igni_server_errors_total` | `igni.http.server.errors` | `http.route` |
| `igni_email_codes_throttled_total` | `igni.email.codes_throttled` | `igni.email.purpose`, `igni.email.reason` |
| `igni_chat_queue_depth` | `igni.chat.queue.depth` | `igni.org.id` |
| `igni_chat_leases_total` | `igni.chat.leases` | `igni.connection.scope` |
| `igni_build_info` | `igni.build.info` | `service.version` |
| `igni_http_requests_total`, `igni_http_request_duration_seconds` | `http.server.request.duration` (s, histogram) | `http.request.method`, `http.route`, `http.response.status_code` (the code, not its class) |
| `igni_chat_queue_wait_seconds` | `igni.chat.queue.wait` (s, histogram) | `igni.org.id` |

And what `/metrics` cannot carry — per organisation, model and connection —
over OTLP only:

| Metric | What it answers | Attributes |
|---|---|---|
| `igni.model.requests` | Model requests that ended, as billed | `igni.org.id`, `igni.producer.kind`, `igni.app.id` (an app or a space), `gen_ai.request.model`, `igni.connection.id`, `igni.connection.kind`, `igni.connection.scope`, `igni.api`, `igni.stream` |
| `igni.model.tokens` | Tokens as the provider billed them | the same, and `gen_ai.token.type` (`input`, `output`) |
| `igni.model.cache.tokens` | Prompt tokens read from (`read`) or written to (`write`) the provider's prompt cache; part of the input | the same, and `igni.cache.operation` |
| `igni.model.request.duration` | Time from the request reaching igni server to its last token (s, histogram) | as `igni.model.requests` |
| `igni.upstream.request.duration` | Time until a model connection answered with a status, or failed (s, histogram); its count by status is the connection's errors and 429s | `igni.connection.id`, `igni.connection.kind`, `igni.connection.scope`, `gen_ai.request.model`, `igni.api`, `http.response.status_code`, `error.type` |
| `igni.budget.utilization` | A usage budget's use in its current window, as a share of its limit (1 is spent), as of the last request checked against it | `igni.org.id`, `gen_ai.request.model`, `igni.budget.period` (`day`, `month`), `igni.budget.limit` (`tokens`, `requests`) |
| `igni.budget.refusals` | Requests refused because a budget was spent | `igni.org.id`, `gen_ai.request.model` |
| `igni.decisions.relay.duration` | Calls relayed to the decision model (s, histogram): `predict` is the Bypass guard's approval check, `decide` an extension's | `igni.decisions.route`, `igni.producer.kind`, `http.response.status_code`, `igni.org.id` |
| `igni.cloud.vms` | VMs the Fleet gateway reports, from its newest snapshot | `igni.org.id`, `igni.producer.kind`, `igni.vm.state` |
| `igni.cloud.vm.memory.usage` | Memory those VMs use (bytes) | `igni.org.id`, `igni.producer.kind` |
| `igni.cloud.vm.network.io.rate` | Network traffic of those VMs (bytes a second; `receive` is into the VMs), from a Fleet that reports it | `igni.org.id`, `igni.producer.kind`, `network.io.direction` (`receive`, `transmit`) |
| `igni.cloud.vm.disk.io.rate` | Disk traffic of those VMs (bytes a second), from a Fleet that reports it | `igni.org.id`, `igni.producer.kind`, `disk.io.direction` (`read`, `write`) |
| `igni.cloud.node.vms`, `igni.cloud.node.memory.usage`, `igni.cloud.node.memory.limit` | Each node's VMs and memory (bytes) | `igni.node.id` |
| `igni.cloud.node.cpu.usage`, `igni.cloud.node.cpu.limit` | Each node's CPUs busy (its VMs' work and its own) and its CPUs, from a Fleet that reports them | `igni.node.id` |
| `igni.cloud.vm.disk.usage`, `igni.cloud.vm.disk.limit` | Disk space those VMs use on their own disks and those disks' size (bytes), from a Fleet that measures it: `volume` is what the guests' filesystems use, `memory` the memory state their node holds; read-only disks one copy serves to many VMs (`image`, `layer`, `base`) are not counted | `igni.org.id`, `igni.producer.kind`, `igni.disk` |
| `igni.cloud.node.disk.usage`, `igni.cloud.node.disk.limit` | Each node's filesystems used and their size (bytes), from a Fleet that measures them | `igni.node.id`, `igni.disk` (`data`, `volumes`) |
| `igni.cloud.queue.waiting` | Wakes waiting for room, from a Fleet that enforces running limits (0.1.17 and later) | `igni.org.id`, `igni.queue.reason` (`org_limit`, `profile_limit`, `app_limit`, `memory`, or a newer Fleet's own) |
| `igni.cloud.queue.oldest` | How long the oldest of those has waited (s) | `igni.org.id`, `igni.queue.reason` |
| `igni.org.info` | Always 1 per organisation, so a dashboard can show the organisation's name where the other metrics carry only its id (`* on (igni_org_id) group_left (igni_org_name)`); read from the organisations table once a minute | `igni.org.id`, `igni.org.name` (the display name its admins gave it) |
| `igni.connection.info` | Always 1 per model connection that has a portal name and was called in the last day, for the same join on `igni_connection_id`; a connection with no name (the static list, a registered node) shows by its id | `igni.connection.id`, `igni.connection.name` (what its admins called it) |

On igni server's own metrics a person is a kind, never an id, a name or an
address: metric attributes are kept forever by whatever stores them. Spans
carry the producer's opaque id (`igni.producer.id`; for a person, their user
id), and so do Fleet's spans and its per-VM metrics, so you can tell whose
workspace or turn a figure is; a person's name and email address are never
exported. An organisation's
and a model connection's display names are the only names exported, on
`igni.org.info` and `igni.connection.info` only and only to your own
collector, so your dashboards can say whose a number is; a renamed
organisation shows under its new name within a minute, a renamed connection
at its next call. The cloud gauges are
reported by the replica that received the gateway's snapshot and go quiet
three intervals after the last one, so take the `max` across replicas.

Through the collector's Prometheus exporter or remote write, names become
Prometheus names (`igni.model.tokens` → `igni_model_tokens_total`,
`igni.org.id` → `igni_org_id`; a unit becomes a suffix, `_seconds`, `_bytes`,
`_bytes_per_second`; a gauge in unit `1` gains `_ratio`, so `igni.budget.utilization` is
`igni_budget_utilization_ratio`, `igni.dependency.up` `igni_dependency_up_ratio`
and `igni.build.info` `igni_build_info_ratio`; and `igni.retention.last_success`
is `igni_retention_last_success_seconds`). observability/README.md §4 has the
rules; the dashboards in §6 are written against them. Some queries a dashboard
starts from:

```promql
# Tokens per organisation and model, per second
sum by (igni_org_id, gen_ai_request_model, gen_ai_token_type) (rate(igni_model_tokens_total[5m]))
# The share of prompt tokens the provider's cache served
sum(rate(igni_model_cache_tokens_total{igni_cache_operation="read"}[1h]))
  / sum(rate(igni_model_tokens_total{gen_ai_token_type="input"}[1h]))
# A connection's 429s per minute
sum by (igni_connection_id) (rate(igni_upstream_request_duration_seconds_count{http_response_status_code="429"}[5m])) * 60
# Upstream latency, p95, per connection
histogram_quantile(0.95, sum by (le, igni_connection_id) (rate(igni_upstream_request_duration_seconds_bucket[5m])))
# Budgets nearly spent
max by (igni_org_id, gen_ai_request_model, igni_budget_period) (igni_budget_utilization_ratio) > 0.8
# Each organisation's VM network traffic into the VMs, bytes a second
sum by (igni_org_id) (max by (igni_org_id, igni_producer_kind) (igni_cloud_vm_network_io_rate_bytes_per_second{network_io_direction="receive"}))
```

### Logs

Every record the API logs — what `LOG_LEVEL` lets through, the same lines
as on standard output — goes to the collector as an OTLP log record, with
the trace and span it was written in, so Grafana goes from a log line to
its request. The message is redacted first: bearer and basic credentials,
JWTs, API keys (`sk-…`, `AKIA…`, `ghp_…`, `xox…-`, `AIza…`, `glpat-…`),
`password=` / `token=` / `api_key=` / `secret=` style values, and every URL
cut to its scheme, host and port (no path, query string or user); a message
is cut at 8,192 characters. The attributes are named, never copied from the
record (nothing a caller passed in `extra=`): `code.function.name`,
`code.line.number`, `code.file.path`, and for an exception
`exception.type`, `exception.message` and `exception.stacktrace`, both
redacted the same way. uvicorn's access line (the path and query string)
and the exporter's own records are not exported; the request's span and
metrics say the rest.

### The decision model

The decisions service (Laya, `containers/decisions`, the chart's
`decisions` block) reads the same `OTEL_*` variables and reports as
`igni-decisions`. Each `/v1/predict` and `/v1/decide` call is a server span
that continues the `traceparent` igni server's relay sends, so igni → igni
server → Laya is one trace: the checkpoint, the priority (`approval` or
`extension`), the number of questions and contexts, whether Laya read only
part of a context, the outcome (`ok`, `unavailable`, `unauthorized`,
`invalid`, `error`) and status, and where its time went —
`igni.decisions.queue_time_s` (behind other calls; approvals go first),
`igni.decisions.inference_time_s` and `igni.decisions.load_time_s`. Metrics:
`igni.decisions.duration`, `igni.decisions.queue.duration`,
`igni.decisions.inference.duration`, `igni.decisions.model.load.duration`
(histograms, seconds, by route, checkpoint, priority, outcome and status),
`igni.decisions.questions`, `igni.decisions.active` and
`igni.decisions.model.loaded`; and its WARNING-and-up log lines, redacted.
The contexts and questions asked, and Laya's answers, are never exported.
It needs an igni-core with the decisions service's telemetry in the image
(`IGNI_CORE_VERSION` 1.0.19 or later, as 0.14.0's image has); the image installs the
`otel` extra.

### igni and the igni app

igni exports to the same collector: `telemetry.otlp` in its managed
settings, or the same `OTEL_*` variables (igni `docs/CONFIGURATION.md`,
"OpenTelemetry") — its runs, model calls and tool calls, its logs, and the
igni app window's spans, which the window hands to igni to export. Its spans
carry no prompt, response, file content or tool argument unless the
organisation sets `capture_content: true`. A turn igni traces continues
through igni server and on to the inference nodes and the decision model.

### One trace across the components

A trace starts in the igni app's window or in igni and is carried on as a W3C
`traceparent` at every hop:

- the igni app's window → igni: the window's spans name igni's trace, and igni
  exports them for it (only igni's own window may hand it spans);
- igni → igni server: every httpx request igni makes carries the trace, and
  igni server continues it;
- igni server → a model connection, an inference node, the decision model or a
  module: the outgoing httpx call carries it on;
- igni → an extension: while igni exports, a tool call carries the trace to the
  MCP server in the request's `_meta`, and an extension built on the SDK's
  `otel` extra continues it;
- Fleet: the gateway continues the trace of a request it is sent and passes it
  to the node agent (Fleet's "OpenTelemetry" page).

So a turn, the model calls and decisions it caused, and the tools it ran are
one trace in Tempo, as long as each component exports to the same collector.

### Sampling and volume

igni server and the decision model keep every trace by default
(`parentbased_always_on`): a trace that igni started and sampled is kept
whole, and one it dropped is dropped here too. To keep fewer, sample in the
collector rather than in each component. The connectors that make the
request rates, the service map and the igni app's numbers read spans, so they
should see all of them; sample only what goes to Tempo, in a second traces
pipeline:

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

Sampling at the source instead (`OTEL_TRACES_SAMPLER=parentbased_traceidratio`,
`OTEL_TRACES_SAMPLER_ARG=0.1` on the component that starts the trace) also
scales down every number made from spans. igni server's own metrics are not
made from spans and stay exact either way.

Metrics grow with what they are about, not with traffic: series per
organisation, model and connection on igni server, per VM and node from
Fleet, per extension and tool. `OTEL_METRIC_EXPORT_INTERVAL` sets how often
they go. Logs follow `LOG_LEVEL`; `OTEL_LOGS_EXPORTER=none` keeps them out of
the collector while traces and metrics still go.

### Never exported

Request and response bodies, headers, the query string and full URL (an
OAuth callback's `code` is in one), the caller's address and user agent,
prompts, completions, file content, credentials, and a person's name or
email address. (A person's opaque user id is exported, as `igni.producer.id`;
see §5.) Span attributes are dropped before export whatever an
instrumentation recorded (`app/observability/otel.py`), log messages are
redacted (`app/observability/text_redactor.py`), and metrics carry only the
attributes listed above.

## 6. Grafana: dashboards for all of it

`observability/` holds what turns §5 into something to look at in your own
Grafana: the collector configuration (OTLP in; Tempo, Prometheus and Loki
out), seven dashboards, alert rules, and a compose stack that runs all of it.
observability/README.md is the full guide; in short:

| Dashboard | It answers |
|---|---|
| igni · Overview | Is every component reporting, which version, are Postgres and Redis reachable, any audit record lost; error rates and request volume for every component; cloud workspaces awake; the busiest organisations and models; the newest errors in the logs |
| igni · Models & cost | Requests and tokens per organisation, model and connection; the prompt cache's share; estimated spend at your prices; time to last token, connection latency, queueing; 429s and errors per connection; budgets |
| igni · Agents & tools | Agent runs and durations; tokens igni used by direction (input, output, cache read and write) and its prompt-cache read share; tool calls by outcome; permission decisions and denials; Laya's latency, where it goes, and its outcomes |
| igni · Cloud workspaces & Fleet | VMs by state; wakes, their failures and times; suspends, snapshots, layer builds; node capacity, CPU and memory; per-VM CPU, memory, disk and network; as igni server sees them, each organisation's workspace network, disk and memory, what waits for room and for how long, traffic by kind of workspace, and each node's CPUs in use against its CPUs; the licence and erasures |
| igni · Extensions | Each extension's requests, errors and latency, tool calls, calls back to igni, logs |
| igni · Artifacts | The Artifacts module: requests and errors, versions written, what is out of date and how whole-tree runs go, the document graph, the embedder, its traces and logs |
| igni · App sessions | The igni app's time to first event, run failures, RPC latency, page load, uncaught errors, desktop backend crashes |
| igni · Trace explorer | Tempo search by service and duration, failed traces, the service map, and each trace's log lines |

**Two views of a cloud workspace.** Cloud workspaces & Fleet reads Fleet's
node agents (per VM, by producer and node) and, in its row "Workspaces and
nodes as igni server sees them", the gauges igni server makes from the Fleet
snapshot it reads for the portal's Cloud page (per organisation and kind of
workspace, per node). igni server's view arrives even when the node agents send
nothing to your collector; each panel's description says which one it reads.

**igni's prompt cache.** "igni's prompt-cache read share by model" on Agents &
tools divides each provider's figures its own way: a model that reports
`cache_write` (Claude) as `cache_read` / (`input` + `cache_read` +
`cache_write`), any other (OpenAI-compatible, Gemini, whose `input` already
holds the cache reads) as `cache_read` / `input`.

**Your own Grafana.** Import `observability/grafana/dashboards/*.json`, or on
Kubernetes let the Grafana sidecar import them as ConfigMaps:

```bash
helm upgrade igni ./charts/igni -f my-values.yaml \
  --set grafanaDashboards.enabled=true \
  --set grafanaDashboards.labels.grafana_dashboard="1"     # what your sidecar selects on
```

Each dashboard picks its Prometheus, Tempo and Loki datasources from selectors,
so nothing in them names yours. Your collector needs the three connectors and
the `transform/promote` processor from `observability/collector/otel-collector.yaml`
(README §2a): the igni app reports spans only, and the connectors make its
metrics and every component's request and error rates.

**The bundled stack.**

```bash
docker compose -f observability/compose.yaml up -d     # Grafana on http://localhost:3000
OTEL_EXPORTER_OTLP_ENDPOINT=http://<that host>:4318    # for every component
```

Pinned images, loopback-only ports, no internet after the pull; the offline
release bundle carries `observability/` beside the chart.

**Alerts.** `observability/prometheus/rules/igni-otel.yaml` (or
`--set monitoring.otelRule.enabled=true` for a PrometheusRule): upstream 429s
and failures, Laya slow or failing, workspace wakes failing, node memory
pressure and dead nodes, the capacity rules below, budgets nearly spent,
layer builds failing, erasures overdue, and most of §3's rules in their OTLP
names. Load it **or** §3's `alerts.yaml`,
by whether igni server's numbers reach Prometheus over OTLP or by scraping
`/metrics`; the rules both have carry the same names.

The §3 overview (`monitoring.dashboard`) reads `/metrics` and is unchanged.
The metric names every dashboard and rule may use are in
`observability/catalog.yaml`, and a test refuses one that names anything else.

### Capacity alerts

Sixteen rules in group `igni-otel.fleet` say when the cloud runs out of room,
and what to do. Rules 1–13 need only Fleet 0.1.16's metrics; 14–16 need Fleet
0.1.17's queue metrics and running limits (`docs/service-identity.md` §11.5).
Rules that read the waiters gauge match `reason=~"|memory"`, so they fire
against a Fleet that sends no `reason` yet. Each rule has a promtool test that
fires it and a near miss that does not
(`observability/prometheus/rules/tests/capacity.test.yaml`,
`make observability-rules-test`).

| # | Alert | Severity | Fires when | Do this |
|---|---|---|---|---|
| 1 | `IgniNodeRefusingStarts` | warning | a node refused more than 3 placements for memory in 15 min, for 10 min | The node answers 507 `insufficient_memory`, so wakes go elsewhere or wait. Read its placement-free, committed and reserve panels. Add a node, lower the profiles' ceiling or normal size, or let idle VMs pause sooner (`idle_before_pause_s`). |
| 2 | `IgniCloudOutOfRoom` | critical | more than 10 node refusals in 15 min while wakes wait for memory, for 10 min | Every node is refusing. Add a node now: compare `igni_gateway_autoscale_desired_nodes` with the serving nodes, then review the profiles' ceilings. |
| 3 | `IgniBalloonGrowsRefused` | warning | a node refuses running guests' memory grows (> 0.05/s), for 15 min | Running workspaces ask for memory the host cannot give above its reserve and run short. Add a node, drain busy workspaces off it, or lower ceilings. |
| 4 | `IgniBalloonGrowsPartial` | info | more than 5 partial grows in 30 min | An early sign of rule 3. Watch the trend and plan capacity. |
| 5 | `IgniNodeMemoryPressure` | warning | tasks waited for memory over 10% of the time (PSI "some"), for 10 min | Wakes and resumes slow down. Add a node or lower ceilings, and check `[memory] host_reserve_mib`. **Changed in 0.15.0:** it read "less than 10% of memory available"; a full page cache tripped it with no pressure at all. |
| 6 | `IgniNodeMemoryThrashing` | critical | every task stalled on memory over 5% of the time (PSI "full"), for 5 min | The host thrashes and an OOM kill is close. Drain the node or suspend workspaces now, then raise the reserve or add capacity. |
| 7 | `IgniNodeNearReserve` | warning | available memory within half a reserve of the reserve, for 10 min | Add a node or lower ceilings; consider `[balloon] deflate_on_oom = false` so guests cannot eat into the reserve. |
| 8 | `IgniNodeBelowReserve` | critical | available memory below the reserve, or a guest's OOM deflate below it, for 2 min | Only guests' own deflates get here, and the kernel OOM killer is next. Drain or suspend now; set `deflate_on_oom = false` or lower ceilings. |
| 9 | `IgniNodeOvercommitted` | warning | the node's placement-free memory is negative, for 15 min | Committed memory is beyond what the node holds above its reserve. Lower ceilings, move workspaces off (drain), or add a node. |
| 10 | `IgniVmsKilledOom` | warning | any VM killed for memory in 30 min | It starts from a clean boot. `vm_limit` (on the portal's "Stopped unexpectedly"): raise that profile's ceiling. `vm` or `node_agent`: the host ran out; treat as rule 8. |
| 11 | `IgniVmsKilled` | warning | more than 2 VMs lost their processes in an hour, by reason | `agent_restart`: read the node agent's journal. `node_restart`: the host's uptime. `firecracker_exit`: the node log has the exit code. Drain a node that keeps doing it. |
| 12 | `IgniWakesTurnedAway` | warning | more than 5 wakes of a class told "busy, retry" in 15 min, for 10 min | Wakes waited out their hold. Check rule 2 first; otherwise raise the organisations' limits on their Usage page. |
| 13 | `IgniWakesWaiting` | info | a non-background wake waited for memory for 15 min without a break | Plan a node, or lower the profiles' normal size. |
| 14 | `IgniQueueWaitLong` | warning | the p95 wait for memory is over a minute, for 15 min | Add a node. A wait behind an organisation's own limit is its choice and never pages. |
| 15 | `IgniQueueTimeouts` | warning | any wake of a class gave up waiting for memory in an hour | The servers had no room within the longest wait. Add capacity, or raise the longest wait under Server › Models & limits › Server limits. |
| 16 | `IgniOrgQueueBacklog` | info | an organisation's work waited 30 min behind its own limits | Raise its limit on its Cloud workspaces › Limits tab, or ask it to stagger its starts. |

`IgniNodeWakeErrors` no longer counts `insufficient_memory`: rule 1 owns a
node refusing for memory, so one refusal pages once.

### Explore and viewers

A trace id on any igni dashboard, an exemplar on a latency graph and a log
line's trace link open the Trace explorer's own trace view, so a Grafana
Viewer can follow them. The service map's node menus (request rate, failed
requests, the node's traces) are Grafana's own links into Explore, which needs
the Explore permission: Viewers do not have it by default, and Grafana sends
them to the home dashboard instead. Grant Explore to the people who should
use those menus, or use the Trace explorer's search panels.

### What each component needs

| Component | Sends | Release |
|---|---|---|
| igni server | traces | 0.7.0 to 0.13.0 |
| igni server | metrics, logs, organisation and connection names, the cloud gauges | 0.14.0 and later |
| igni | traces and metrics of runs, model calls and tool calls (Agents & tools) | 1.0.18 and earlier, with its `otel` extra |
| igni | logs, the igni app window's spans, the extension hand-off, the prompt cache's `cache_read` and `cache_write` tokens | 1.0.19 and later |
| The decision model | spans, metrics and logs | an image with igni-core 1.0.19 or later, as 0.15.0's is |
| The igni app | the window's spans (App sessions) | 1.0.19 and later, with igni 1.0.19 or later |
| Fleet gateway and node agents | traces and metrics (Cloud workspaces & Fleet) | 0.1.14 and later |
| Fleet gateway | each VM's network and disk traffic and each node's CPU, to igni server | 0.1.14 and later |
| Fleet gateway and node agents | each VM's disk space used against its size (volume, memory state) and each node's filesystems, to igni server and over OTLP | 0.1.16 and later |
| Fleet gateway and node agents | node memory committed against the host reserve, memory pressure, balloon grows refused, VMs killed by reason and connection re-authentications (Cloud workspaces & Fleet) | 0.1.16 and later |
| Fleet gateway and node agents | the queue: who waits for room, how long, what was admitted, timeouts and deferred jobs (Cloud workspaces & Fleet) | 0.1.17 and later |
| Extensions | traces, metrics and logs | igni-service and igni-extension 0.3.0 and later, with the `otel` extra |
| Artifacts and its embedder | traces, metrics and logs (Artifacts) | 0.1.8 and later |

A component that does not send yet leaves its panels empty and breaks
nothing else. With an older Fleet, the Cloud workspaces & Fleet dashboard
shows only the VM counts igni server reports (`igni_cloud_vms`);
`igni.cloud.vm.network.io.rate`, `igni.cloud.vm.disk.io.rate` and the node CPU
gauges are not exported, and the portal's Usage says traffic is not reported.
Before Fleet 0.1.16 the disk space gauges (`igni.cloud.vm.disk.*`,
`igni.cloud.node.disk.*`, and the node agents' `igni_node_vm_disk_*_bytes`
and `igni_node_disk_*_bytes`) are not exported either, and Usage's **Disk
used** says it needs Fleet 0.1.16.
An older igni server ignores the new fields a newer Fleet sends.

### Sizing the bundled stack

Measured on a real deployment on 2026-12-06 (a KVM host running igni server, the
decision model, a Fleet gateway and node agent and one person's cloud workspace,
all exporting to `observability/compose.yaml`): docker stats and the volumes'
sizes every 30 seconds for 11 hours. The traffic was one window sending a turn
about every 50 seconds (each turn several model requests through igni server,
a decision-model call, tool calls, an extension's tool), plus the Fleet
gateway's long poll of igni server, which never stops.

| Container | Memory, median | Memory, peak | CPU, median | CPU, peak (30 s sample) |
|---|---|---|---|---|
| Grafana | 283 MiB | 374 MiB | 0.8% | 90% (dashboards loading) |
| Tempo | 230 MiB | 1.2 GiB (a search over 2,000 traces) | 0.3% | 168% (the same search) |
| Loki | 75 MiB | 117 MiB | 0.6% | 6% |
| The collector | 100 MiB | 109 MiB | 0.1% | 7% |
| Prometheus | 91 MiB | 116 MiB | 0.3% | 19% |

Together about 800 MiB of memory and well under one CPU core in steady
state; a trace search in Grafana briefly takes Tempo past a GiB. Disk over
the four hours the components exported: Tempo grew about 22 MiB an hour,
Prometheus about 6 MiB an hour, Loki under 1 MiB an hour and Grafana not at
all. Most of Tempo's growth was igni server's own database spans under the
gateway's long poll (about 190 spans every 25 seconds per gateway), not the
people's turns: with no turns at all it still grew about 14 MiB an hour.
Since then a long poll exports its request span and its first read's
statements only, not each once-a-second recheck's (the Traces table in §5),
so that idle share is gone; the figures above are from before the change
and have not been measured again.

The stack keeps metrics 15 days (`--storage.tsdb.retention.time=15d` in
`compose.yaml`), and traces and logs 7 days (`block_retention: 168h` in
`tempo/tempo.yaml`, `retention_period: 168h` in `loki/loki.yaml`). At these
rates one gateway and a handful of busy people fill about 4 GB of traces and
2 GB of metrics over the retention. For a small or medium deployment, give the
stack 2 vCPUs, 2–4 GB of memory and 20–50 GB of disk; a busy one should sample
its traces ("Sampling and volume" in §5).

## What we do not collect

No usage reporting, no crash reporting, no model telemetry, no analytics
in the portal beyond an optional GTM tag that is gated on the vendor's
own hostname and therefore inert in your deployment. OpenTelemetry (§5)
exports only to a collector you name, and never to us. The igni client keeps
its framework's own run telemetry (Agno's, to `os-api.agno.com`) off, and
forces it off under air-gapped mode. The CLI's update check against PyPI can
be switched off. See `docs/COMPLIANCE_TRACKER.md` row DP-5, and the test
that defends the claim.
