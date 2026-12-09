The server does not host a model. It keeps a list of inference endpoints you run — vLLM instances, or anything else that speaks the OpenAI API — and leases one node per request. If you own the GPUs, this is the page that explains how they get into that list, how a request picks between them, and which defaults will bite.

## One list of nodes

igni server routes chat over your nodes and nothing else. Every node in the list serves chat: there is one list, and no way to split it.

0.7.0 removed the two-pool model. A node then declared which pools it served — `chat` for interactive completions, `codeindex` for batch indexing — and pointing the two at different nodes was what stopped a batch indexing run from starving the developers waiting on a completion. Nothing in igni server ever took a `codeindex` lease, because CodeIndex runs its own nodes from its own configuration; a node carrying only `codeindex` was registered here and used by nothing this server does. A node no longer has `pools` at all: not in registration, not on the portal's node page, not in storage, where migration 0029 drops the column. A `pools` key left in a configuration file written for an earlier release is ignored rather than refused, so the file still loads.

## Every connection is one organisation's

A connection added in the portal — a node or a cloud model service — belongs to **one organisation**, with its credentials, its models, each model's settings and its defaults, and it lives in that organisation's own database. Nothing in the portal is shared: the same provider account used by two organisations is two connections, each with its own models and limits. Deleting an organisation deletes its connections and their credentials.

An organisation's traffic is routed only to its own connections, then to the backends the server's operator defined outside the portal (the static file and nodes that register themselves, which every organisation uses and nobody changes from the portal). Another organisation's connection is never a candidate — not for a model nobody else serves, not as a failover, not when everything else is full — its models are not in the organisation's `/v1/chat/models` or `/v1/portal/inference/models`, a group cannot be pinned to them, and a refusal never names one. A new organisation has no connections until its admins add some.

| Who | Sees and changes |
|---|---|
| Organisation admin | its own organisation's connections: everything about them, credentials, defaults and each model's settings. Another organisation's answers `404`, exactly as an id that does not exist. |
| Super admin | any organisation's, by naming it: `?org_id=` on `GET /v1/portal/inference`, `GET`/`PATCH`/`DELETE /v1/portal/inference/nodes/{id}` and its `discover` and `drain`, and `org_id` in the body of `POST /v1/portal/inference/nodes`; absent, the organisation it acts in. `GET /v1/portal/inference/overview` lists every organisation's connections and the operator's backends, read-only. |
| Member | nothing |

Requests in flight are counted per organisation, connection and model (`{org}@{connection}` in Redis). Each replica caches an organisation's connections for its backend reload interval (30 s); the replica that changes one routes the change at once.

**Upgrading from 0.12.** Migration 0048 copies every connection into the database of each organisation it served — an organisation's own one under its id; a shared one available to all into every organisation's, and one available to chosen organisations into each chosen one's, each under a new id (its name plus a random suffix) with the same credentials, models and settings — and then drops the shared plane's `inference_nodes` and `inference_node_orgs`. Run the migrations as usual (`make migrate`, or the chart's migrate job): the copy creates the organisations' table where their own migration (t0044) has not yet. A drain set on a shared connection does not carry over to its copies.

**Usage budgets.** An organisation's admins, or a super admin, give the organisation a budget on a model, per calendar day or month in UTC: tokens (input plus output), requests, or both — on the model's page in the portal, or with `PATCH /v1/portal/orgs/{org_id}/model-budgets` `{"model", "period": "day" | "month", "max_tokens", "max_requests"}`, which changes that one budget: a limit sent is set, `null` removes it, one left out is kept, and a budget left with neither is removed (audited). They read them with what was used this period (`GET` on the same path: `used_tokens`, `used_requests`, `resets_at`, and who changed each last). A budget is per model name in the organisation, so it counts the model on every connection the organisation uses that serves it. A budget applies to everything that chats on the organisation's account — people, apps and spaces — on `/v1/chat/completions` and `/v1/messages` alike. Once one is spent, the next request is refused with `403` and a sentence for the person, such as *Your organisation has used this month's allowance for claude-opus-5-5. It resets on 1 January.*, before anything is sent upstream; nothing is queued. Use is counted when a call ends, so requests already running when a budget runs out still finish: an organisation can go over by what it had in flight. The count lives in Redis (`igni:server:usage:{org}:{model}:{day|month}:{period}`), only for models with a budget, kept two days after a day ends and 35 days after a month ends; a count Redis lost is rebuilt from the organisation's usage rows. A budget or count that cannot be read lets the request through.

A connection an organisation admin adds brings the organisation's own credentials. It may not use an auth method that signs as the server itself — `ambient`, `managed_identity`, `impersonate` or `assume_role` — because that would spend the install's cloud access on one organisation's behalf; `GET /v1/portal/inference/auth-methods` marks those `server_identity: true`. Nor may its address be the server's own loopback, a link-local or cloud metadata address (`169.254.169.254`), or a name that resolves to one when it is saved; the same applies to **discover** and to testing a connection before it is added. A super admin adding one for an organisation has neither restriction.

The server picks every connection's id — the name typed, plus a random suffix — so no id an admin types can collide with, or reveal, another organisation's.

## Describing a node

A node is a JSON object with these fields:

| Field | Default | Notes |
|---|---|---|
| `id` | required | Namespaces the concurrency gauge, so it must be unique across every source. Nodes registered through the API or added in the portal are additionally constrained to `^[A-Za-z0-9._-]+$`, max 128 chars. |
| `base_url` | required | Must start with `http://` or `https://`. Rejected at the door otherwise. |
| `models` | required | Every id the node answers to. `model: "x"` is accepted for a single-model node; when both are given, `models` wins. |
| `api_key` | `null` | Only if the node is behind an auth proxy. Sent as `Authorization: Bearer`. |
| `max_concurrent` | `64` | Requests in flight before the server routes elsewhere. Roughly the vLLM instance's `--max-num-seqs`. |
| `multimodal` | `false` | Whether its models accept images. A request carrying an image goes only to a connection where its model does, while one does. See [Each model's own settings](#each-models-own-settings). |
| `max_output_tokens` | `null` | The longest reply, in tokens, a request may ask of this node. A request asking for more is sent with this number instead; one asking for less, or naming none, goes as sent. `null` leaves each model to what its server's listing reported, else to the provider. See [Output length](#output-length). |
| `model_settings` | `[]` | Each served model's own settings, `[{"model", "enabled", "multimodal", "max_output_tokens", "max_concurrent"}]`, at most one entry per model; a `null` setting takes the connection's. See [Each model's own settings](#each-models-own-settings). |

```json
[
  {
    "id": "gpu-fixed-01",
    "base_url": "http://gpu-fixed-01.internal:8000/v1",
    "model": "igni-1.0-4b",
    "max_concurrent": 64
  },
  {
    "id": "gpu-lora-01",
    "base_url": "http://gpu-lora-01.internal:8000/v1",
    "models": ["igni-1.0-4b", "sql", "docs"],
    "max_concurrent": 32
  }
]
```

The second node is a vLLM process started with LoRA adapters: one GPU, one KV cache, three selectable model ids. Capacity and sticky routing stay per node; only selection is per model.

That array reaches the server by one of two settings, or neither:

| Setting | Default | What it does |
|---|---|---|
| `inference_backends_path` | `''` | Path to the JSON file (a ConfigMap or bind mount). Wins when both are set. A path that does not exist raises rather than being ignored — startup logs it as a warning and carries on, and every request that needs the backend list fails afterwards. |
| `inference_backends` | `''` | The same JSON inline, for compose and single-node installs. |
| `node_registration_token` | `''` | Shared secret GPU nodes present to register themselves. Empty disables the registration API entirely. |

Settings are read from the environment case-insensitively (`INFERENCE_BACKENDS_PATH`), with `__` nesting — `AI__UPSTREAM_TIMEOUT` sets `ai.upstream_timeout`.

Nodes can also come from two other places: an organisation's admin adding one in the portal (stored in that organisation's own database, used by that organisation only, never expires), and nodes that register themselves. Precedence runs **static, then pinned, then registered** — the further from the deployment's own configuration, the less a node gets to override. The merged list is re-read every 30 seconds, so adding a GPU does not need a restart.

## Cloud model providers

A node does not have to be a GPU you run. igni server also speaks to the managed Claude and OpenAI-compatible endpoints of the three clouds, as nodes in the same list, routed and load-balanced the same way. Which provider a node is, is its **`kind`**:

| `kind` | What it reaches | Wire |
|---|---|---|
| `openai` *(default)* | a vLLM node, or anything else that speaks the OpenAI API | `POST /v1/chat/completions` |
| `azure_openai` | Azure OpenAI's v1 API | `POST /v1/chat/completions` |
| `vertex_openai` | Vertex AI's OpenAI-compatible endpoint (Gemini, open models) | `POST /v1/chat/completions` |
| `anthropic` | Anthropic's own API, or an Anthropic-compatible gateway | `POST /v1/messages` |
| `bedrock` | Claude on AWS Bedrock | `POST /v1/messages` |
| `vertex_anthropic` | Claude on Vertex AI | `POST /v1/messages` |
| `azure_anthropic` | Claude in Microsoft Foundry | `POST /v1/messages` |

Leave `kind` out and a node is `openai` — so the GPU nodes above need nothing new. A cloud node takes the same `id`, `models`, `max_concurrent` and `multimodal` fields, plus a few of its own:

| Field | For | Notes |
|---|---|---|
| `kind` | all | One of the seven above. Defaults to `openai`. |
| `base_url` | all | Required for `openai` and `azure_openai`. For the others it is **derived** from `kind`, `region` and `project` when left empty (see below); set it explicitly only to reach a private endpoint. |
| `region` | `bedrock`, `vertex_openai`, `vertex_anthropic` | Required for those three; rejected on any other kind. |
| `project` | `vertex_openai`, `vertex_anthropic` | The Google Cloud project. Required for Vertex; rejected on any other kind. |
| `model_ids` | all | A map from the id the caller asks for to the provider's own name — an Azure deployment name, or `google/gemini-2.5-pro`. Every key must also appear in `models`. |
| `auth` | all | How the server authenticates (see below). Omit it to take the kind's default. |
| `auth_settings` | all | The non-secret settings the chosen method needs — a client id, a tenant, a service account, a role ARN. |
| `credential` | some methods | The method's secret (a client secret, a service-account key, an AWS secret access key). Stored encrypted and never returned. |
| `api_key` | some methods | A static bearer key, or Azure's resource key. Stored encrypted and never returned. |

When `base_url` is empty, the server builds it from the kind:

- `vertex_openai` / `vertex_anthropic` → `https://{region}-aiplatform.googleapis.com/...` for the project and region (the host drops the region prefix when `region` is `global`);
- `bedrock` → `https://bedrock-runtime.{region}.amazonaws.com`;
- `anthropic` → `https://api.anthropic.com`.

### Ambient credentials, or static ones

Each cloud kind can authenticate either with a **static** secret you give igni server, or with the server's **own cloud identity** — its instance role, workload identity or managed identity — so no key is stored at all. That is the `auth` field; omit it and the server picks the kind's default, which is `ambient` (the server's own identity) for every cloud kind, and `none` for a plain `openai` node.

| `auth` | Cloud | What it uses | Needs |
|---|---|---|---|
| `none` | `openai` | no Authorization header | — |
| `api_key` | `openai`, `azure_openai`, `azure_anthropic`, `anthropic` | a static key (Azure's own `api-key` header for `azure_openai`, otherwise `Authorization: Bearer`) | `api_key` |
| `ambient` | Azure, Vertex, Bedrock | the server's own cloud identity — Azure `DefaultAzureCredential`, GCP Application Default Credentials, the AWS default credential chain | — |
| `managed_identity` | `azure_openai`, `azure_anthropic` | a user-assigned Azure managed identity | `auth_settings.client_id` |
| `client_secret` | `azure_openai`, `azure_anthropic` | an app registration | `auth_settings.tenant_id`, `auth_settings.client_id`, `credential` (the client secret) |
| `impersonate` | `vertex_openai`, `vertex_anthropic` | the server identity impersonating a service account | `auth_settings.service_account` |
| `service_account_key` | `vertex_openai`, `vertex_anthropic` | a service-account JSON key | `credential` (the JSON key) |
| `assume_role` | `bedrock` | the server identity assumes an IAM role (STS) | `auth_settings.role_arn` (and optionally `external_id`) |
| `access_keys` | `bedrock` | a static IAM user | `auth_settings.access_key_id`, `credential` (the secret access key) |

`anthropic` offers only `api_key`; the other cloud kinds default to `ambient` and offer the static methods beside it. The ambient path means igni server reaches the model with the identity the machine already runs as — an instance profile or IRSA role on AWS, workload identity or an attached service account on GCP, a system managed identity on Azure — and there is nothing to rotate or leak. Bedrock requests are signed with SigV4 (not a bearer token) whichever AWS method is used; token-based methods are renewed by the server as they expire.

A node whose fields do not fit its kind is refused at load with the reason — a Vertex node with no project, a `region` on an `anthropic` node, a method the kind does not offer, a missing setting, an `api_key` where a `credential` was wanted. A broken static file fails every request; the portal and node-registration paths refuse the one node and say why.

### Examples

A GPU node, an Azure OpenAI deployment, Claude on Bedrock with the server's own role, and Gemini on Vertex, in one list:

```json
[
  {
    "id": "gpu-fixed-01",
    "base_url": "http://gpu-fixed-01.internal:8000/v1",
    "model": "igni-1.0-4b",
    "max_concurrent": 64
  },
  {
    "id": "azure-eu",
    "kind": "azure_openai",
    "base_url": "https://acme.openai.azure.com/openai/v1",
    "models": ["gpt-5"],
    "model_ids": {"gpt-5": "gpt-5-deployment"}
  },
  {
    "id": "bedrock-eu",
    "kind": "bedrock",
    "region": "eu-central-1",
    "models": ["claude-opus-5-5"],
    "auth": "ambient"
  },
  {
    "id": "vertex-eu",
    "kind": "vertex_openai",
    "project": "acme-ai",
    "region": "europe-west4",
    "models": ["gemini-pro"],
    "model_ids": {"gemini-pro": "google/gemini-2.5-pro"}
  }
]
```

Static secrets go in the same object. An Azure app registration:

```json
{
  "id": "azure-eu",
  "kind": "azure_openai",
  "base_url": "https://acme.openai.azure.com/openai/v1",
  "models": ["gpt-5"],
  "auth": "client_secret",
  "auth_settings": {"tenant_id": "...", "client_id": "..."},
  "credential": "<the client secret>"
}
```

A cloud node can come from any of the three sources below — the static file, the inline setting, or the portal (an organisation's **Models & limits**, where the secret is entered once and comes back only as "set"). The same precedence — static, then pinned, then registered — applies.

## Letting a cluster register itself

Editing a ConfigMap and waiting for a rollout is the wrong workflow for hardware you start on Tuesday and stop on Wednesday. Set `node_registration_token` and three verbs appear, authenticated with `X-Igni-Node-Token`:

```bash
curl -sS -X POST https://igni.internal/v1/nodes \
  -H "X-Igni-Node-Token: $IGNI_NODE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"id":"gpu-burst-01",
       "base_url":"http://gpu-burst-01.internal:8000/v1",
       "model":"igni-1.0-4b",
       "max_concurrent":64}'
# {"id":"gpu-burst-01","registered_at":...,"heartbeat_interval_seconds":60}

curl -sS -X POST .../v1/nodes/gpu-burst-01/heartbeat -H "X-Igni-Node-Token: $IGNI_NODE_TOKEN"
curl -sS -X DELETE .../v1/nodes/gpu-burst-01       -H "X-Igni-Node-Token: $IGNI_NODE_TOKEN"
```

A registration survives **180 seconds** without a heartbeat, and the response tells you the interval to use (60 seconds) rather than making you hardcode it. That expiry is the point: a spot reclaim or a kernel panic never gets to run the delete, and a node that stopped answering drops out of rotation on its own. Registering is idempotent — re-registering an id replaces it, which is how a rescheduled node moves address. A heartbeat for an expired id answers **404**, meaning "register again with your full description". Claiming an id that the static config names is **409**, where the automation that got it wrong can see it. A delete is idempotent too: **204** whether or not the node was there.

Unset the token and these routes answer 404 rather than advertising a disabled endpoint; a wrong token is 401. Set it to fewer than 32 characters and startup warns: it is compared without any attempt limit, so its length is the whole of its strength.

## How a request picks a node

Per `acquire`, in order: keep the connections the caller's organisation may use (its own, and the operator's backends), drop the drained ones, keep those serving the requested model (membership, so a LoRA adapter counts), then — over the organisation's own first, and the operator's backends only if none of its own is chosen —

1. **Sticky.** The caller is pinned to their last node for **6 hours**, keyed by model and user. A vLLM node keeps a prefix/KV cache and the next turn shares almost all of its prefix; landing elsewhere re-decodes the whole context. If the pinned node is full, the pin is skipped rather than queued behind.
2. **Least loaded by ratio.** `in_flight / max_concurrent`, so an 8-slot node with 4 in flight is treated as exactly as loaded as a 64-slot node with 32. A node at 1.0 is never chosen.
3. **Lease.** In-flight work is a live gauge in Redis, not a rolling window, and leases older than the 900-second timeout are pruned on read so a SIGKILLed worker does not walk a node out of rotation permanently.

If the chat request named no model, the model pinned by the caller's group is used; if the group pins none either, the node's first model id is.

When the first node fails, the request is attempted at most **3 times** — the first try plus two retries — with a `0.25s × attempt` pause, excluding the node that just failed; the failed node's slot is handed back first. On a deployment where the failed node is the only candidate, the retry falls back to it rather than failing outright — except after a `429`: the only node that just said it is rate-limited is not asked again at once, and its answer goes back to the caller. A 4xx that is not 408 or 429 is *not* retried — the request does not change between nodes.

| Condition | Answer |
|---|---|
| Requested model served by nobody | `404`, listing what is available |
| Nothing configured at all, or nothing the organisation may use | `503` — a deployment problem, retrying will not help |
| Every node at its concurrency limit | The request **waits its turn** in a queue, shared fairly between organisations and then between people and apps. After `CHAT_QUEUE_MAX_WAIT_SECONDS` (900) it gets `429` with `Retry-After: 30`; with `CHAT_QUEUE_MAX_LENGTH` (2000) already waiting in that replica, it gets the 429 at once |
| Node answered 4xx | the node's own status, passed through. A `429` keeps the provider's own wait: its `retry-after-ms` or `Retry-After` header, else a wait its message names ("try again in 20s"), rounded up to whole seconds, becomes the caller's `Retry-After` and is named in the sentence ("Please wait 20 seconds before retrying."), streamed or not; with none named, `Retry-After: 30` |
| Node answered 5xx, or a 200 with an unreadable body | `502` |
| Node went silent partway through | `504` |

Non-streaming calls use `ai.upstream_timeout` (default **300.0** seconds). Streaming uses a fixed connect 10s / read 120s / write 10s / pool 10s — not configurable.

## Watching your nodes, and taking one out

`GET /v1/portal/inference` (org admins only — base URLs describe a private network) answers one flat list: the organisation's own connections and the operator's backends — each with its `scope` (`organization`, or `shared` for the operator's) and `owner_org_id` — with one set of totals over them: the in-flight count, the capacity and the utilisation over every node that can take work, plus each node's own load and health. A drained node keeps its row but is left out of the totals, so a machine that is out of rotation does not flatter the numbers. Health comes from `GET {base_url}/models` with a 3-second timeout, cached 15 seconds, deliberately not a completion. A node that answers is still **degraded** if it rejects the credentials, does not serve the models it is configured for, has stopped heartbeating for 180 seconds, or is at its limit. A cloud connection whose provider lists its models is asked for one page of that listing (5-second timeout, same cache): `GET /v1/models?limit=1` on Anthropic's API, `ListInferenceProfiles` with `maxResults=1` on Bedrock; it is healthy when the provider answers, degraded when it refuses the credentials or answers an error, unreachable when nothing answers, and healthy-but-not-listing for a gateway without the listing or Bedrock keys that may not list. Vertex AI, Azure and a private Bedrock endpoint are healthy when the server can get their credentials; a stored Azure key is checked by its first request.

The server also scrapes the node's own `/metrics` — at the server root, with a trailing `/v1` stripped — for `vllm:num_requests_running`, `vllm:num_requests_waiting`, `vllm:kv_cache_usage_perc` (or the older `gpu_cache_usage_perc`), prefix-cache hits and preemptions. `waiting` is the one to watch: anything queued inside the node means `max_concurrent` is set too high for that hardware, and it downgrades the node to degraded.

An organisation's connections are its admins' (and a super admin's) to change; the operator's backends a super admin's alone. `POST /v1/portal/inference/nodes/{id}/drain` works for a node from any source, stops it being selected and being advertised, and leaves in-flight requests to finish on it. Watch its `in_flight` fall to zero, then work on it. A drain has no expiry and survives the node re-registering — only `DELETE .../drain` clears it. Draining an id nothing serves is refused with a `404` rather than quietly applying to nothing. An organisation admin who drains one of the operator's backends gets a `403`; one of another organisation's connections gets the same `404` as an id that does not exist.

Each usage row records the connection that served the turn (`backend_id`) and its scope (`backend_scope`: `organization`, or `shared` for the operator's backends), and `igni_chat_leases_total{scope}` counts requests by the scope that served them — an organisation's own capacity running dry shows as its traffic moving to `shared`.

## How the agent reaches a model

The agent never talks to a GPU. On start it calls `GET /v1/chat/models`, which returns the model ids its organisation may use — its own connections' and the operator's backends' — and deliberately no upstream URL. igni registers each one locally with the api key set to the sentinel `cloud_token`, swapped for the access token the agent already holds at call time: a model the server serves on Anthropic's Messages API (the entry's `"api": "anthropic"`) at `{api_url}`, where igni calls `POST /v1/messages`, and any other at `{api_url}/v1`, as an OpenAI-compatible model. Each takes the entry's `max_output_tokens` as its output limit (igni-core 1.0.15 and later) and its `multimodal` flag as whether the model can see images: a model listed `multimodal` is sent attached images and can open image files with `read_document`, and one listed without it is text-only. Entries you wrote yourself are never overwritten. When you set no default model, igni picks one: your last `/model` choice while the server still serves it, else the model your group's main agent names (igni-core 1.0.16 and later), else the first entry listed.

The list answers a person's session, an app's token and a space's token alike (an app in the cloud runs igni too); for an app in a group, and its spaces, the group's default model comes first, which igni takes as its default. A person's list is not reordered.

Each entry also carries `max_output_tokens` and its `max_output_tokens_source`, which the agent uses as the model's `max_tokens`, and `context_length` when a server reported one; see [Output length](#output-length).

`api_url` defaults to empty, and discovery is skipped quietly until you set it in `~/.igni/config.yaml` — and again when no access token is stored, since the call is made with one. The fetch has a 3-second timeout and every failure is soft: the agent boots on whatever is already in local config.

On the CLI, `--model` chooses, `-m/--message` sends one message and `-p/--pipe` reads stdin. There is no terminal chat UI; interactive use is the desktop app. How a model is chosen when nobody names one is in [Models and the Factory](/docs/core/models-and-the-factory).

## Each model's own settings

A connection's `max_concurrent`, `multimodal` and `max_output_tokens` are the defaults for every model it serves. A model may have its own, in `model_settings`:

| Setting | `null` means | Its own value |
|---|---|---|
| `enabled` | on | `false`: this connection neither routes the model nor lists it. When no other connection serves it, it leaves `/v1/chat/models`, a request naming it is refused as an unserved model is, and a group or agent cannot be set to it. A request naming no model gets the first model switched on. |
| `multimodal` | the connection's `multimodal` | Whether the model accepts images here. `/v1/chat/models` says `multimodal: true` for a model only when it accepts them on every connection serving it. |
| `max_output_tokens` | the connection's, else what its server reported | 1 to 1,000,000. See [Output length](#output-length). |
| `max_concurrent` | the connection's limit only | 1 to 10,000, and not above the connection's own `max_concurrent`. The model's requests in flight on this connection are counted apart: at its limit the next request for it goes to another connection serving it, or waits in the queue, as it does when a whole connection is full. |

Set them in the portal (the connection's **Models** tab: a card per model found on the server, Enabled or Disabled, opening the model's own page, where an empty field takes the connection's value and says which), in `model_settings` on `POST` or `PATCH /v1/portal/inference/nodes` (a `PATCH` replaces the whole list; `[]` clears it), or on a node in `INFERENCE_BACKENDS`. A model the connection does not serve, a model named twice, or a number out of bounds is refused; so is dropping a model that still has settings. Setting them is audited with each model's name and values.

A request carrying an image (an `image_url` part on `/v1/chat/completions`, an `image` block on `/v1/messages`, a tool result's included) goes only to a connection where its model accepts images. When none of the connections serving the model does, it is routed as any other request and the provider answers.

`model_max_output_tokens` (`[{"model", "max_output_tokens"}]`) is still taken on `POST` and `PATCH`, as each model's `max_output_tokens`, and is deprecated; it may not be given beside `model_settings`.

## Output length

Every model entry in `GET /v1/chat/models` has a `max_output_tokens`, the longest reply igni should ask for, and `max_output_tokens_source`, where it came from. Each connection that serves the model to the caller's organisation gives its number for it, first of:

| Source | `max_output_tokens_source` | Where it is set |
|---|---|---|
| The model's own maximum on the connection | `set` | `model_settings`, or the model's page in the portal |
| The connection's `max_output_tokens` | `connection` | the connection's **Max output tokens** |
| What the server's own model listing reported for the model | `detected` | found when the connection is added, and on **Refresh models** |

The entry is the smallest of the connections' numbers, with that one's source. When no connection gives one, both are `null` and the provider's own maximum applies: igni sends no limit on an OpenAI-compatible request, and on Anthropic's Messages API, which requires one, igni-core sends 8,192 and logs that the connection should set one. No model name decides a limit. The entry's `context_length` is the smallest context length the servers' listings reported, or `null`.

A server's listing (`GET {base_url}/models`, for an own server; Anthropic's and Bedrock's own listings for those kinds, see [Adding a connection](#adding-a-connection)) is read for the fields each server documents, and nothing is guessed for one that reports none:

| Server | Field | Kept as |
|---|---|---|
| vLLM, SGLang | `max_model_len` | context length (prompt and reply together, never a maximum output) |
| OpenRouter | `top_provider.max_completion_tokens`, `context_length` | maximum output, context length |
| Groq | `max_completion_tokens`, `context_window` | maximum output, context length |
| Mistral | `max_context_length` | context length |
| LM Studio | `max_context_length` in its own `/api/v0/models`, asked when `/v1/models` reported nothing and the address ends in `/v1` | context length |
| Ollama, OpenAI, LiteLLM and others whose listing carries ids alone | — | nothing |
| Anthropic's API (`GET /v1/models`) | `max_tokens`, `max_input_tokens` | maximum output, context length |
| Bedrock (`ListInferenceProfiles`, `ListFoundationModels`) | — | nothing: neither reports a limit |

The connection keeps what was reported as `detected_limits` (`[{"model", "max_output_tokens", "context_length"}]`), shown on its page and each model's; `POST /v1/portal/inference/nodes/{node_id}/discover` replaces it with what the server says now.

The number for a model is also a ceiling at the proxy, on `/v1/chat/completions` (`max_tokens` and `max_completion_tokens`) and on `/v1/messages` (`max_tokens`). A request asking for more is sent with that number. Set the connection's in the portal (**Max output tokens** on the connection), in `PATCH /v1/portal/inference/nodes/{node_id}` (`null` leaves each model to what its server reported), or on a node in `INFERENCE_BACKENDS`. A model that writes less than the connection's default, such as `gpt-5-chat-latest`, gets its own `max_output_tokens` on the connection that serves it ([Each model's own settings](#each-models-own-settings)).

## Adding a connection

The portal adds a connection in four steps, each a call to the server: the provider and its address and credentials; **Test connection**; the models; a name. Nothing is stored before the last.

**Test connection** is `POST /v1/portal/inference/nodes/draft/test` with the draft (`kind`, `base_url`, `region`, `project`, `auth`, `auth_settings`, `api_key`, `credential` — the fields of a create, without its models). The server calls the provider with exactly those credentials, through a credentials cache of its own that is dropped with the request, and answers `200` with `listing` (`listed`, `not_listable` or `failed`), `credentials` (`accepted`, `refused`, `obtained` — a token was had and the provider not asked — or `not_checked`), `reachable`, the `models` it listed (`[{"id", "display_name"}]`, in the provider's order), their `detected` limits, and a `detail` for a person. A draft the router could not use, or an organisation admin's that signs as the server or points at it, is a `422`.

What each kind lists, and why:

| Kind | Asked | Lists |
|---|---|---|
| `openai` | `GET {base_url}/models` | every id it serves; a `404` is `not_listable` |
| `anthropic` | `GET {base_url}/v1/models`, every page (`limit=1000`, `after_id`) | every model, with its display name and limits; a gateway answering `404` is `not_listable` |
| `bedrock` | `ListInferenceProfiles` and `ListFoundationModels` on `bedrock.{region}.amazonaws.com`, signed with the connection's keys | the active inference profiles that route only to Claude (a system profile by its id, an application profile by its ARN), then the Claude text models called on demand by their own id. Keys that may not list (`AccessDeniedException`) are accepted keys and `not_listable`; a private endpoint is `not_listable` |
| `vertex_openai`, `vertex_anthropic` | nothing; the credentials' token is fetched | `not_listable`: Model Garden's listing is v1beta1 only, is the publisher's whole catalogue rather than what the project enabled, and reports no limits |
| `azure_openai`, `azure_anthropic` | nothing; a token method's token is fetched | `not_listable`: a resource's deployments are listed by Azure's management API, which igni does not call |

Being listed is not being callable — a Bedrock account lists models it was never granted — so every model can be tested: `POST /v1/portal/inference/nodes/draft/models/test` (the draft plus `model`, the provider's own id) before the connection exists, `POST /v1/portal/inference/nodes/{node_id}/models/test` (`{"model"}`, igni's name for it: a served model is sent by the provider's id its `model_ids` maps it to, any other name as the provider's own id) after. Each sends one request for one output token the way real traffic is sent — the chat or Messages call of the kind, addressed and signed by the proxy's own code — and answers `200` with `outcome` (`ok`, `not_found`, `no_access`, `bad_credentials`, `unreachable` or `other`), `latency_ms`, the provider's `status_code` and its `message`, stripped of addresses and secrets. An OpenAI reasoning model that refuses `max_tokens` is asked once more with `max_completion_tokens`.

A model the provider did not list is added by its id, one row each, and its test is the proof. The create (`POST /v1/portal/inference/nodes`) takes the names in `models`, the provider's id for any that differ in `model_ids`, and what the test listed in `discovered_models` and `detected_limits`; a kind that does not list keeps neither. `POST /v1/portal/inference/nodes/{node_id}/discover` lists again with the stored credentials for every kind that lists, and is a `422` for Vertex AI and Azure.

## Thinking blocks from another conversation

Claude signs each thinking block for the conversation it came from. When a history changes under one — compacted, edited, or resumed somewhere else — Claude refuses the whole request: `Invalid signature in thinking block. The block is bound to a different conversation.` So on `/v1/messages`, a request to a Claude model that turns thinking on, on a backend kind `AI__THINKING_DROP_BLOCK_BACKENDS` lists, is sent with `thinking.block_binding.prefix_mismatch_behavior: drop_block` and the `thinking-binding-controls-2026-08-01` beta, and Claude drops the block instead of refusing. Each Claude kind takes the beta its own way: the `anthropic-beta` header for `anthropic`, `azure_anthropic` and `vertex_anthropic`, `anthropic_beta` in the body for `bedrock`. Betas the caller sent are kept, and not repeated. A request that sets its own `prefix_mismatch_behavior` is sent as it is, and so is one with thinking off or to a model whose id does not name Claude. The list is comma-separated and defaults to `anthropic,azure_anthropic`, the kinds this was proven on. `bedrock` and `vertex_anthropic` are untested against the beta; add them to the list to try it there (`AI__THINKING_DROP_BLOCK_BACKENDS=anthropic,azure_anthropic,bedrock,vertex_anthropic`). `AI__THINKING_DROP_MISMATCHED_BLOCKS=false` turns this off for the whole server, whatever the list says.

## When a provider refuses

A provider's refusal reaches the caller with the provider's own reason, in the error shape each route's SDK reads: `{"type": "error", "error": {"type", "message"}}` on `/v1/messages`, `{"error": {"message", "type", "code"}}` on `/v1/chat/completions`, as the response body or, once a stream has started, as its last event. The message is igni server's sentence and the provider's own message after it, such as `The inference node refused the request (400): messages.7.content.0: Invalid signature in thinking block…`; the type and code are the provider's. Only those fields of the provider's body are read, never the rest, which can carry the prompt back. Anything in the message shaped like an address, a key or a token is replaced with `[url]` or `[redacted]`, and the message is cut at 1,000 characters. A body that is not an error body leaves the sentence alone.

## Limits worth knowing

- **`max_concurrent` is advisory.** Going over does not fail — work queues *inside* the node, where the server can neither see nor balance it. The node's `waiting` gauge is the only thing that reveals it.
- **A leaked lease costs 900 seconds.** Until the staleness sweep prunes it, that node looks one busier than it is.
- **An image request to a model no connection marks as accepting images is still sent.** Routing prefers a connection where the model accepts images, and waits for one when they are all full, but refuses nothing: with none marked, it goes where any request would.
- **Draining every node is not handled gracefully by chat.** The server raises a distinct "all drained" error with a sentence telling you to resume one from the portal, and the chat endpoint does not catch it — the caller gets a generic 500 instead of that sentence.
- **Redis is load-bearing.** Leases, sticky pins, drains, registrations and the health cache all live there. A Redis restart empties the registry; live nodes re-announce within one heartbeat and static nodes are unaffected. Drain lookups deliberately fail *open*, so during a Redis outage a drained node may briefly take traffic again.
- **A broken static file fails every request; a broken registry does not.** Malformed JSON or a duplicate id raises at load, while an unreachable registry degrades to the static and pinned nodes.

## Where to go next

- **[Administering your organisation](/docs/server/administering-your-organisation)** — with models serving, the next step is admitting the people who will use them.
- **[Server configuration reference](/docs/server/server-configuration)** — the backend, timeout and queue settings behind this page.
- **[Models and the Factory](/docs/core/models-and-the-factory)** — igni's own models, and serving LoRA adapters.
