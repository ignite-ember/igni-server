The server does not host a model. It keeps a list of inference endpoints you run — vLLM instances, or anything else that speaks the OpenAI API — and leases one node per request. If you own the GPUs, this is the page that explains how they get into that list, how a request picks between them, and which defaults will bite.

## One list of nodes

igni server routes chat over your nodes and nothing else. Every node in the list serves chat: there is one list, and no way to split it.

0.7.0 removed the two-pool model. A node then declared which pools it served — `chat` for interactive completions, `codeindex` for batch indexing — and pointing the two at different nodes was what stopped a batch indexing run from starving the developers waiting on a completion. Nothing in igni server ever took a `codeindex` lease, because CodeIndex runs its own nodes from its own configuration; a node carrying only `codeindex` was registered here and used by nothing this server does. A node no longer has `pools` at all: not in registration, not on the portal's node page, not in storage, where migration 0029 drops the column. A `pools` key left in a configuration file written for an earlier release is ignored rather than refused, so the file still loads.

## Shared connections, and an organisation's own

A connection — a node or a cloud model service — is either **shared** or **one organisation's own**.

- A **shared** connection is the super admin's and serves every organisation on the install. Every node in the static file, every node that registers itself, and every connection that was there before 0.10 is shared. Only a super admin adds, changes, drains or removes one.
- An **organisation's own** connection is added from the portal by that organisation's admins, with that organisation's own keys. Only its admins (and a super admin) see it, and only its traffic is ever routed to it. Deleting the organisation deletes its connections and their credentials.

An organisation uses its own connections and the shared ones. When both serve the model a request asks for, its own is tried first and a shared one only when none of its own can take the request: none of them serves the model, every one is at its limit or drained, or the one it was on just failed. Another organisation's connection is never a candidate — not for a model nobody else serves, not as a failover, not when everything else is full — and a refusal never names one.

| Who | Sees | Adds | Changes, drains, removes |
|---|---|---|---|
| Super admin | every connection, with its owner | shared (the default), or one for any organisation (`"scope": "organization"`, `"org_id"`) | every connection |
| Organisation admin | the shared ones and its own | its own organisation's only | its own; a shared one answers `403`, another organisation's `404` exactly as an id that does not exist |
| Member | nothing | nothing | nothing |

**A shared connection for chosen organisations.** A shared connection added from the portal serves every organisation until the super admin chooses some: `"available_to": "chosen", "org_ids": [...]` when adding it (`POST /v1/portal/inference/nodes`) or later (`PATCH /v1/portal/inference/nodes/{node_id}`; `"available_to": "all"` widens it again). An organisation that is not chosen is treated as if the connection were not there: it is never routed to for that organisation, its models are not in that organisation's `/v1/chat/models` or `/v1/portal/inference/models`, its Models page does not show it, and a group pinned to a model only it serves gets the usual refusal for a model it cannot be served. The super admin sees it with its chosen organisations (`available_to`, `available_org_ids` on `GET /v1/portal/inference` and on the connection); a chosen organisation's admin sees `available_to: "chosen"` and no list of the others. Only a super admin may choose (`403` otherwise); an organisation's own connection cannot be narrowed (`422`), nor can a node from the static file or a registering one, which stay open to every organisation. A change is audited (`connection`, `mode` and `organisations` as `{from, to}`), and the replica that made it lists it at once; others catch up within their backend reload interval (30 s) and model list cache (60 s).

**Usage budgets.** The super admin can give an organisation a budget on a model, per calendar day or month in UTC: tokens (input plus output), requests, or both (`PUT /v1/portal/orgs/{org_id}/model-budgets` `{"budgets": [{"model", "period": "day" | "month", "max_tokens", "max_requests"}]}`, which replaces the organisation's whole set; audited). Its admins read them with what was used this period (`GET` on the same path: `used_tokens`, `used_requests`, `resets_at`). A budget applies to everything that chats on the organisation's account — people, apps and spaces — on `/v1/chat/completions` and `/v1/messages` alike. Once one is spent, the next request is refused with `403` and a sentence for the person, such as *Your organisation has used this month's allowance for claude-opus-5-5. It resets on 1 January.*, before anything is sent upstream; nothing is queued. Use is counted when a call ends, so requests already running when a budget runs out still finish: an organisation can go over by what it had in flight. The count lives in Redis (`igni:server:usage:{org}:{model}:{day|month}:{period}`), only for models with a budget, kept two days after a day ends and 35 days after a month ends; a count Redis lost is rebuilt from the organisation's usage rows. A budget or count that cannot be read lets the request through.

An organisation admin's connection brings its own credentials. It may not use an auth method that signs as the server itself — `ambient`, `managed_identity`, `impersonate` or `assume_role` — because that would spend the install's cloud access on one organisation's behalf; `GET /v1/portal/inference/auth-methods` marks those `server_identity: true`. Nor may its address be the server's own loopback, a link-local or cloud metadata address (`169.254.169.254`), or a name that resolves to one when it is saved; the same applies to **discover**. A super admin's connection has neither restriction.

Connection ids are unique across the install, whoever owns them: they name the concurrency gauge in Redis.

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
| `max_output_tokens` | `null` | The longest reply, in tokens, a request may ask of this node. A request asking for more is sent with this number instead; one asking for less, or naming none, goes as sent. `null` uses the model family's default in `/v1/chat/models` and holds no request. See [Output length](#output-length). |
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

Nodes can also come from two other places: an admin adding one by hand in the portal (stored in Postgres, never expires), and nodes that register themselves. Precedence runs **static, then pinned, then registered** — the further from the deployment's own configuration, the less a node gets to override. The merged list is re-read every 30 seconds, so adding a GPU does not need a restart.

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

A cloud node can come from any of the three sources below — the static file, the inline setting, or the portal (*Deployment → Inference*, where the secret is entered once and comes back only as "set"). The same precedence — static, then pinned, then registered — applies.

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

Per `acquire`, in order: keep the connections the caller's organisation may use (its own and the shared), drop the drained ones, keep those serving the requested model (membership, so a LoRA adapter counts), then — over the organisation's own first, and the shared ones only if none of its own is chosen —

1. **Sticky.** The caller is pinned to their last node for **6 hours**, keyed by model and user. A vLLM node keeps a prefix/KV cache and the next turn shares almost all of its prefix; landing elsewhere re-decodes the whole context. If the pinned node is full, the pin is skipped rather than queued behind.
2. **Least loaded by ratio.** `in_flight / max_concurrent`, so an 8-slot node with 4 in flight is treated as exactly as loaded as a 64-slot node with 32. A node at 1.0 is never chosen.
3. **Lease.** In-flight work is a live gauge in Redis, not a rolling window, and leases older than the 900-second timeout are pruned on read so a SIGKILLed worker does not walk a node out of rotation permanently.

If the chat request named no model, the model pinned by the caller's group is used; if the group pins none either, the node's first model id is.

When the first node fails, the request is attempted at most **3 times** — the first try plus two retries — with a `0.25s × attempt` pause, excluding the node that just failed; the failed node's slot is handed back first. On a deployment where the failed node is the only candidate, the retry falls back to it rather than failing outright. A 4xx that is not 408 or 429 is *not* retried — the request does not change between nodes.

| Condition | Answer |
|---|---|
| Requested model served by nobody | `404`, listing what is available |
| Nothing configured at all, or nothing the organisation may use | `503` — a deployment problem, retrying will not help |
| Every node at its concurrency limit | The request **waits its turn** in a queue, shared fairly between organisations and then between people and apps. After `CHAT_QUEUE_MAX_WAIT_SECONDS` (900) it gets `429` with `Retry-After: 30`; with `CHAT_QUEUE_MAX_LENGTH` (2000) already waiting in that replica, it gets the 429 at once |
| Node answered 4xx | the node's own status, passed through — except `429`, which becomes `429` with `Retry-After: 30` |
| Node answered 5xx, or a 200 with an unreadable body | `502` |
| Node went silent partway through | `504` |

Non-streaming calls use `ai.upstream_timeout` (default **300.0** seconds). Streaming uses a fixed connect 10s / read 120s / write 10s / pool 10s — not configurable.

## Watching your nodes, and taking one out

`GET /v1/portal/inference` (org admins only — base URLs describe a private network) answers one flat list of the connections the caller sees — each with its `scope` (`shared` or `organization`) and `owner_org_id` — with one set of totals over them: the in-flight count, the capacity and the utilisation over every node that can take work, plus each node's own load and health. A drained node keeps its row but is left out of the totals, so a machine that is out of rotation does not flatter the numbers. Health comes from `GET {base_url}/models` with a 3-second timeout, cached 15 seconds, deliberately not a completion. A node that answers is still **degraded** if it rejects the credentials, does not serve the models it is configured for, has stopped heartbeating for 180 seconds, or is at its limit.

The server also scrapes the node's own `/metrics` — at the server root, with a trailing `/v1` stripped — for `vllm:num_requests_running`, `vllm:num_requests_waiting`, `vllm:kv_cache_usage_perc` (or the older `gpu_cache_usage_perc`), prefix-cache hits and preemptions. `waiting` is the one to watch: anything queued inside the node means `max_concurrent` is set too high for that hardware, and it downgrades the node to degraded.

Changing a shared connection is a super admin's job, and an organisation's own is its admins' too. `POST /v1/portal/inference/nodes/{id}/drain` works for a node from any source, stops it being selected and being advertised, and leaves in-flight requests to finish on it. Watch its `in_flight` fall to zero, then work on it. A drain has no expiry and survives the node re-registering — only `DELETE .../drain` clears it. Draining an id nothing serves is refused with a `404` rather than quietly applying to nothing. An organisation admin who drains, edits or removes a shared connection gets a `403`; one of another organisation's gets the same `404` as an id that does not exist.

Each usage row records the connection that served the turn (`backend_id`) and its scope (`backend_scope`: `shared` or `organization`), and `igni_chat_leases_total{scope}` counts requests by the scope that served them — an organisation's own capacity running dry shows as its traffic moving to `shared`.

## How the agent reaches a model

The agent never talks to a GPU. On start it calls `GET /v1/chat/models`, which returns the model ids its organisation may use — its own connections' and the shared ones' — and deliberately no upstream URL, and registers each one locally pointing at `{api_url}/v1` with the api key set to the sentinel `cloud_token`, swapped for the access token the agent already holds at call time. Entries you wrote yourself are never overwritten; if no default is set, the first entry in the local registry becomes it.

Each entry also carries `max_output_tokens`, which the agent uses as the model's `max_tokens`; see [Output length](#output-length).

`api_url` defaults to empty, and discovery is skipped quietly until you set it in `~/.igni/config.yaml` — and again when no access token is stored, since the call is made with one. The fetch has a 3-second timeout and every failure is soft: the agent boots on whatever is already in local config.

On the CLI, `--model` chooses, `-m/--message` sends one message and `-p/--pipe` reads stdin. There is no terminal chat UI; interactive use is the desktop app. How a model is chosen when nobody names one is in [Models and the Factory](/docs/core/models-and-the-factory).

## Each model's own settings

A connection's `max_concurrent`, `multimodal` and `max_output_tokens` are the defaults for every model it serves. A model may have its own, in `model_settings`:

| Setting | `null` means | Its own value |
|---|---|---|
| `enabled` | on | `false`: this connection neither routes the model nor lists it. When no other connection serves it, it leaves `/v1/chat/models`, a request naming it is refused as an unserved model is, and a group or agent cannot be set to it. A request naming no model gets the first model switched on. |
| `multimodal` | the connection's `multimodal` | Whether the model accepts images here. `/v1/chat/models` says `multimodal: true` for a model only when it accepts them on every connection serving it. |
| `max_output_tokens` | the connection's, else the family's default | 1 to 1,000,000. See [Output length](#output-length). |
| `max_concurrent` | the connection's limit only | 1 to 10,000, and not above the connection's own `max_concurrent`. The model's requests in flight on this connection are counted apart: at its limit the next request for it goes to another connection serving it, or waits in the queue, as it does when a whole connection is full. |

Set them in the portal (the **Models** table on the connection, one row per model it serves: a blank cell takes the connection's value, and its placeholder says which), in `model_settings` on `POST` or `PATCH /v1/portal/inference/nodes` (a `PATCH` replaces the whole list; `[]` clears it), or on a node in `INFERENCE_BACKENDS`. A model the connection does not serve, a model named twice, or a number out of bounds is refused; so is dropping a model that still has settings. Setting them is audited with each model's name and values.

A request carrying an image (an `image_url` part on `/v1/chat/completions`, an `image` block on `/v1/messages`, a tool result's included) goes only to a connection where its model accepts images. When none of the connections serving the model does, it is routed as any other request and the provider answers.

`model_max_output_tokens` (`[{"model", "max_output_tokens"}]`) is still taken on `POST` and `PATCH`, as each model's `max_output_tokens`, and is deprecated; it may not be given beside `model_settings`.

## Output length

Every model entry in `GET /v1/chat/models` has a `max_output_tokens`, the longest reply igni should ask for. Each connection that serves the model to the caller's organisation gives its number for it: the model's own maximum when an admin set one on the connection (`model_settings`), else the connection's `max_output_tokens`. The entry is the smallest of them. When none of them gives one, it is the model family's default, matched on the model id's longest prefix (a routing prefix such as `us.anthropic.` or `openai/` is ignored). When the family is unknown too, it is `null`.

| Model id starts with | Default |
|---|---|
| `claude-fable-`, `claude-mythos-`, `claude-opus-5`, `claude-opus-4-6`, `claude-opus-4-7`, `claude-opus-4-8`, `claude-sonnet-5`, `claude-sonnet-4-6` | 128,000 |
| `claude-opus-4-0`, `claude-opus-4-1`, `claude-opus-4-2025` | 32,000 |
| `claude-3-haiku` | 4,096 |
| `claude-3` | 8,192 |
| `claude-`, any other | 64,000 |
| `gpt-5` | 128,000 |
| anything else | none |

A connection's own `max_output_tokens` is also a ceiling at the proxy, on `/v1/chat/completions` (`max_tokens` and `max_completion_tokens`) and on `/v1/messages` (`max_tokens`). A request asking for more is sent with the connection's number; the family default does not hold requests. Set it in the portal (**Max output tokens** on the connection), in `PATCH /v1/portal/inference/nodes/{node_id}` (`null` goes back to the family default), or on a node in `INFERENCE_BACKENDS`.

The table knows families, not every model in them: `gpt-5-chat-latest` writes far less than `gpt-5`'s 128,000. Give such a model its own `max_output_tokens` on the connection that serves it ([Each model's own settings](#each-models-own-settings)) rather than waiting for a release. A model's own number is reported for it and holds a request for it at the proxy, the same way as the connection's.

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
