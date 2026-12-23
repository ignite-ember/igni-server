Laya is igni's decision model: the last check in Bypass mode before a tool call runs, and the model behind an extension's `host.decide`. On a desktop, igni runs it beside itself. A cloud workspace does not — its image carries no model and downloads none — so it asks igni server, at the address it already has, with the credential it already holds. igni server relays the call to a decisions service you run beside it. No VM is configured for this; you set two values on the server.

Without one, `/v1/decisions` answers `503` with `Retry-After: 300`, cloud igni keeps that answer for five minutes instead of asking on every call, and Bypass's last check is its rules alone, said once in the workspace's log.

## What it is

The service is `python -m igni_core.decisions_server` from `igni-core[decisions]`, published as the `igni-decisions` image beside `igni-api` and `igni-portal` (built from `containers/decisions/Dockerfile`, which pins the igni-core version). It listens on 8730 and answers only a caller that sends its secret; igni server sends `DECISIONS_SECRET`, and the service reads the same value as `IGNI_DECISIONS_SECRET`.

It runs on CPU. Plan for about 2 GiB of memory with the approvals checkpoint loaded (measured), more once extensions' general checkpoints load, a first decision of 10–25 seconds while the model loads, and well under a second after that. One replica answers one call at a time and puts approvals ahead of extensions' calls, across every caller; for more, see [Scaling decisions (Laya)](#scaling-decisions-laya).

The model itself, about 1.6 GB, is not in the image. It downloads from Hugging Face into the service's `HF_HOME` (`/models`) on first use, so that directory is a volume.

## The settings

| Setting | Default | What it does |
|---|---|---|
| `DECISIONS_URL` | `''` | The decisions service, e.g. `http://igni-decisions:8730`. Empty: `/v1/decisions` answers 503 with `Retry-After`. |
| `DECISIONS_SECRET` | `''` | The secret igni server sends it. Any long random string. |
| `DECISIONS_TIMEOUT_SECONDS` | `300` | How long one relayed decision may take; a first one waits for the model to load. |
| `DECISIONS_GUARD_URL` | `''` | Where the Bypass guard's checks (`predict`, and `health`) go. Empty: `DECISIONS_URL`. |
| `DECISIONS_EXTENSIONS_URL` | `''` | Where extensions' `host.decide` calls (`decide`) go. Empty: `DECISIONS_URL`. |
| `DECISIONS_AUDIT` | `true` | An audit row per relayed decision (see below). |

Each URL may list several replicas, comma separated: `http://laya-1:8730,http://laya-2:8730`.

Each relayed `predict` and `decide` leaves a row in the organisation's audit trail: the producer that asked (`person`, `app` or `space`, with the actor), the checkpoints asked or routed to, the number of questions and contexts, the latency, the status and how many replicas were asked. Never the texts, the questions' wording or the scores. At one row per Bypass check, a busy deployment writes many; `DECISIONS_AUDIT=false` turns them off.

`/v1/decisions/predict`, `/v1/decisions/decide` and `/v1/decisions/health` accept any producer's credential: a person's session (from their desktop or their cloud workspace), an app's token, a space's token. A service that cannot be reached answers `503` with `Retry-After: 30`; one that refuses the server's secret answers `503` naming that, never `401`, because the caller's own credential was fine.

## With Helm

```yaml
decisions:
  enabled: true
  image:
    repository: ghcr.io/ignite-ember/igni-decisions   # or your registry's copy
secrets:
  decisionsSecret: "<any long random string>"        # or DECISIONS_SECRET in secrets.existingSecret
```

The chart adds a Deployment, a Service (`<release>-decisions:8730`), and a `5Gi` ReadWriteOnce PersistentVolumeClaim for the model (`decisions.modelCache`), and sets the API's `DECISIONS_URL` to that Service. `decisions.url` points the API at a service you run elsewhere instead. With `networkPolicy.enabled`, only the API reaches the service; its download from Hugging Face needs an `egress` entry with `components: [decisions]`.

## With Docker Compose

Put `DECISIONS_URL=http://decisions:8730` and `DECISIONS_SECRET` in your env file, and add the overlay:

```bash
IGNI_DECISIONS_IMAGE=ghcr.io/ignite-ember/igni-decisions:<version> \
  docker compose -f docker-compose.prod.yml -f docker-compose.decisions.yml --profile bundled up -d
```

The model lands in the `laya_models` volume.

## Air-gapped

The offline bundle does not carry the decisions image or the model: together they would add well over 2 GB to every release for a feature that is optional. Mirror the `igni-decisions` image into your registry as you do the others, and pre-seed the model:

1. On a machine that can reach the internet, with `igni-core[decisions]` installed: `HF_HOME=/tmp/laya python -m igni_core.prefetch_models`.
2. Copy `/tmp/laya/hub` into the model volume (`/models/hub`) — the PersistentVolumeClaim (`decisions.modelCache.existingClaim` for one you filled yourself) or the `laya_models` volume.
3. Set `decisions.airGapped: true` (Compose: `IGNI_AIR_GAPPED=1` in the env file). The service then loads the model from the volume only and never reaches the network; an incomplete copy is refused with a message saying what to copy.

## Seeing it in your Grafana

With `OTEL_EXPORTER_OTLP_ENDPOINT` set in its environment — the chart's `otel` block does it for the API and the decision model together; in Compose, the env file both read — the service exports to your OpenTelemetry collector as `igni-decisions`. Each predict and decide call is a span in the same trace as the igni turn and igni server's relay that asked for it, with its checkpoint, priority (`approval` or `extension`), outcome, and the time it spent queued behind other calls, running, and waiting for the model to load; the same numbers are histograms (`igni.decisions.duration`, `igni.decisions.queue.duration`, `igni.decisions.inference.duration`, `igni.decisions.model.load.duration`), beside `igni.decisions.questions`, `igni.decisions.active` and `igni.decisions.model.loaded`. The contexts and questions asked, and the answers, are never exported. It needs an igni-core with this telemetry in the image (1.0.19 or later, as the published image has from 0.14.0 and now has 1.0.22; see below), and without an endpoint nothing is built.

## Scaling decisions (Laya)

Laya is a ModernBERT-large classifier (421M parameters) run in fp32 on CPU: about 1.7 GB of memory per loaded checkpoint, and one forward pass answers every question of a call. Measured on a 2-vCPU server, one replica answers about 1–2 calls a second, and batching on CPU adds nothing: the cores are already busy. A customer with 8 agents running in Auto saw Bypass checks queue for up to 90 seconds behind one replica. Stay on fp32: bf16 moves the scores the threshold was measured on.

There are three ways to add capacity, and they combine.

**Replicas.** More copies of the service, each with its own queue. igni server spreads calls across them: a URL listing several starts each call at the next, and a single name behind Compose's DNS or a Kubernetes Service works too, because the server opens a connection per attempt. A replica that cannot be reached, or answers `503`, hands the call to the next at once; one already asked is asked again after its `Retry-After`, waited at most 2 seconds since the caller is waiting. After 3 attempts (or every listed replica, if more), the last answer goes back to igni with its own `Retry-After`. A call that timed out is not asked again.

- Compose: `IGNI_DECISIONS_REPLICAS=<n>` (or `--scale decisions=<n>`). Every replica mounts the one `laya_models` volume, so the model is fetched once.
- Helm: `decisions.replicaCount`. A ReadWriteOnce claim attaches to one node, so more than one replica needs `decisions.modelCache.type: emptyDir` (a cache per pod; set `decisions.modelCache.prefetch: true` so an init container fetches the model before the pod is ready) or `decisions.modelCache.accessMode: ReadWriteMany` on a storage class that offers it. `decisions.podDisruptionBudget.enabled` keeps `minAvailable` through a drain; `decisions.autoscaling.enabled` scales on CPU (off by default). The chart refuses several replicas on one ReadWriteOnce claim, and an emptyDir with `airGapped`.

**Workers.** `IGNI_DECISIONS_WORKERS=<n>` (`--workers`, Helm `decisions.workers`) runs n model copies in one process, each with its own queue: approvals still go first within each, and a call goes to the copy with the fewest callers. torch's threads are split between them. Every worker costs its own ~1.7 GB per loaded checkpoint (up to three: typed-decisions, english, multilingual), so size memory as `workers × checkpoints × 1.7 GB` plus the process itself, and raise `decisions.resources` with it. Workers help on a node with more cores than one forward pass uses; on 2 vCPU, add replicas on other nodes instead.

**A GPU.** The published image carries CPU torch only. A GPU needs an image built from `containers/decisions/Dockerfile` with torch from PyTorch's CUDA index instead of the CPU one, scheduled with `decisions.nodeSelector` / `tolerations` and a GPU in `decisions.resources`. That path is not published or measured by us; measure its throughput before sizing on it.

Workers and approvals-only are igni-core's: they need an image whose `IGNI_CORE_VERSION` is igni-core 1.0.18 or later, as the published image is from 0.13.0. An older one ignores the two variables and serves everything with one copy.

### Approvals apart from extensions

Bypass checks are the calls a person waits on; extensions' `host.decide` calls are batches nobody watches. Run them on separate pools:

- `IGNI_DECISIONS_APPROVALS_ONLY=1` (`--approvals-only`, Helm `decisions.approvalsOnly: true`) loads `typed-decisions` alone and never fetches `english` or `multilingual`: about half the memory. An extension's call to it is answered `503`.
- `DECISIONS_GUARD_URL` sends the Bypass checks to that pool, `DECISIONS_EXTENSIONS_URL` sends extensions' calls to another (Helm: `decisions.guardUrl`, `decisions.extensionsUrl`; with `decisions.enabled`, the release's own service is `DECISIONS_URL`, so set `decisions.approvalsOnly` and point `decisions.extensionsUrl` at the other pool).

### Sizing for agents in Auto

Each tool call an agent makes in Auto (Bypass) that no rule settles and that is not read-only is one Laya call, so the load is calls per second at peak, and it depends on what the agents do. Measure it: every relayed check is an audit row (`route` `/v1/decisions/predict`), so the busiest minute's rows divided by 60 is your peak rate. Then:

`replicas (or workers) for approvals ≥ peak calls per second ÷ calls per second one answers`

One replica on 2 vCPU answers about 1–2 a second (measured). The one data point we have: 8 parallel agents in Auto on one such replica queued checks for up to 90 seconds, so that load needs several. A queue shows as `latency_ms` in the audit rows climbing well past the model's own sub-second answer.

An approvals-only replica needs about 2 GiB (`decisions.resources.requests.memory: 3Gi` leaves room); one that also serves extensions, up to 6 GiB once all three checkpoints are loaded.

### Which igni-core the image runs

The image installs `igni-core[decisions]` at its own pin, `IGNI_CORE_VERSION` in `containers/decisions/Dockerfile`, not the server's version. To move it on: change that line (the next release ships it), build an image yourself with `docker build --build-arg IGNI_CORE_VERSION=<version> containers/decisions`, or have a release run install another with the release workflow's `decisions_igni_core_version` input. The image's `dev.igni.igni-core.version` label says which it carries. Releases publish it for `linux/amd64` and `linux/arm64`.

