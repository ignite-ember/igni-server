Laya is igni's decision model: the last check in Bypass mode before a tool call runs, and the model behind an extension's `host.decide`. On a desktop, igni runs it beside itself. A cloud workspace does not — its image carries no model and downloads none — so it asks igni server, at the address it already has, with the credential it already holds. igni server relays the call to a decisions service you run beside it. No VM is configured for this; you set two values on the server.

Without one, `/v1/decisions` answers `503` with `Retry-After: 300`, cloud igni keeps that answer for five minutes instead of asking on every call, and Bypass's last check is its rules alone, said once in the workspace's log.

## What it is

The service is `python -m igni_core.decisions_server` from `igni-core[decisions]`, published as the `igni-decisions` image beside `igni-api` and `igni-portal` (built from `containers/decisions/Dockerfile`, which pins the igni-core version). It listens on 8730 and answers only a caller that sends its secret; igni server sends `DECISIONS_SECRET`, and the service reads the same value as `IGNI_DECISIONS_SECRET`.

It runs on CPU. Plan for about 2 GiB of memory with the approvals checkpoint loaded (measured), more once extensions' general checkpoints load, a first decision of 10–25 seconds while the model loads, and well under a second after that. One replica serves a deployment: it puts approvals ahead of extensions' calls, across every caller.

The model itself, about 1.6 GB, is not in the image. It downloads from Hugging Face into the service's `HF_HOME` (`/models`) on first use, so that directory is a volume.

## The settings

| Setting | Default | What it does |
|---|---|---|
| `DECISIONS_URL` | `''` | The decisions service, e.g. `http://igni-decisions:8730`. Empty: `/v1/decisions` answers 503 with `Retry-After`. |
| `DECISIONS_SECRET` | `''` | The secret igni server sends it. Any long random string. |
| `DECISIONS_TIMEOUT_SECONDS` | `300` | How long one relayed decision may take; a first one waits for the model to load. |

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

The chart adds a Deployment, a Service (`<release>-decisions:8730`), and a `5Gi` PersistentVolumeClaim for the model (`decisions.modelCache`), and sets the API's `DECISIONS_URL` to that Service. `decisions.url` points the API at a service you run elsewhere instead. With `networkPolicy.enabled`, only the API reaches the service; its download from Hugging Face needs an `egress` entry with `components: [decisions]`.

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
