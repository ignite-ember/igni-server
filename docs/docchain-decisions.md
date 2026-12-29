# DocChain decisions: an ask decided anywhere wakes the run that asked

When an agent in igni wants to make a call its policy says a person must approve, igni writes the ask to DocChain as
an `agent_action` document and the run waits (DocChain's `docs/DECISIONS_AND_APPROVALS.md`, "Agent actions"). The
approver may decide from the phone, the portal or DocChain itself, while nobody has the asking run's window open.
This is how igni server hears of it and wakes that run.

**Status:** built: the webhook route, the check, the drop of repeats, the wake (SRV-4, SRV-6), and telling approvers
that an ask waits for them (SRV-5). Not built: igni server making the watch itself (an org admin makes it, below), and
reaching a phone whose app is closed (push, SRV-7).

## The watch

DocChain tells of decisions through a watch (DocChain's `docs/WATCHES.md`, "Decisions"). Each organisation keeps one,
made in its DocChain. DocChain tells a watch only of documents its owner may read: an app's VMs write their asks as
the app, so a watch made as the app hears all of them; a person's igni writes as the person's own agent
(`docs/service-identity.md` §9.3), and its asks are read by that agent, the person and the ask's approvers, so a watch
made as a person hears only those they decide or started. A watch that hears every person's asks is not built yet.

```json
POST {docchain}/docchain/watches
{"name": "igni: agent actions", "project_id": "<the asks' project>", "type_id": "<agent_action's id>",
 "fires": "decisions", "notify": ["field:started_by"]}

PUT {docchain}/docchain/watches/{id}/webhook
{"url": "<webhook_url, below>"}
→ {"secret": "..."}        // shown this once
```

The org admin then gives igni server the watch's id and that secret:

| Call | Does |
|---|---|
| `GET /v1/portal/orgs/{org}/docchain/decision-watch` | `webhook_url` (this server's `PUBLIC_BASE_URL` + `/v1/docchain/watch-events`), and the `watch_id` set, if any. Never the secret. |
| `PUT /v1/portal/orgs/{org}/docchain/decision-watch` `{"watch_id", "secret"}` | Take the organisation's events from this watch, in place of any set before. 409 unless the organisation approved a DocChain service (the approved service shipping `igni.docchain`), or when another organisation keeps that watch. |
| `DELETE /v1/portal/orgs/{org}/docchain/decision-watch` | Take no more: DocChain's calls are refused from then on. |

An org admin in theirs, the super admin in any; each set and drop is in the audit trail. The secret is sealed under
the deployment's key (`app/services/secrets/cipher.py`) and listed for rotation (`tools/rotate_secret_key.py`).

## The webhook: `POST /v1/docchain/watch-events`

No igni token: DocChain signs each call, and the signature is the authentication.

- **Signed for a watch kept here.** The body names its watch; igni server finds the organisation that keeps it and
  checks `X-DocChain-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` with that watch's secret, in
  constant time. A watch nobody keeps, a wrong signature or none: 401, saying no more.
- **Now.** A call signed more than five minutes from igni server's clock, either way, is refused (401), so a call taken
  off the wire cannot be sent again later.
- **Once.** DocChain sends at least once, so an event may come again, alone or in a later batch. Each event's `seq` is
  unique in its watch: an event is marked taken (`docchain_events_taken`, in the organisation's database) once it is
  acted on, and one already taken is dropped. Two calls racing with the same event may both act on it; what they do
  is keyed on the event too, so a person is still told once. Taken marks are cleared after two days, DocChain having
  given up on a batch after one.
- **A failure is sent again.** An event that fails to be acted on fails the call (5xx), and DocChain sends the batch
  again with backoff for a day; the events already taken are dropped then.
- The answer: `{"taken": <events acted on now>, "repeats": <events dropped as taken before>}`.

## `pending`: an ask waits (SRV-5)

Handed to `AskNotices.waiting(docchain, event)`. A `pending` event names the ask's approvers (`approvers`: the people
its policy names in DocChain, a group as its members, while they may read it; DocChain's `docs/WATCHES.md`,
"Decisions"), apart from its `recipients`, the run's starter. Each approver gets one notification from DocChain's
extension:

```json
{"org_id": "…", "source": "igni.docchain", "kind": "approval", "title": "An agent is waiting for your approval",
 "body": "", "actor": "", "target": {"page": "igni.docchain", "params": {"slug": "<the ask's slug>"}}}
```

- **The organisation and the slug, nothing more.** Not the tool, its input or who asked: the approver reads the ask
  in DocChain, as they may. The target opens DocChain's page at the ask; an extension without that page gets no
  target.
- **Only the organisation's people.** An approver who is not an active member is told nothing, as with any service's
  notification (`docs/service-identity.md` §10.1).
- **Once per version.** Keyed `approval:<document_id>:<n>`: the same version sent again tells nobody twice, and a later
  version that waits is told again.
- **Within seconds, without push.** The people told are woken with an `approval` event on their notification stream
  (`GET /v1/notifications/stream`: `event: approval`, its `id` the cursor, as `waiting` has), on every server process:
  the wake travels through Postgres `NOTIFY` (`igni_approval_waiting`), as a changed group policy does, because
  DocChain's call reaches one replica and the approver's stream may be held by another. A client that does not know
  `approval` reads it as `waiting`, so igni reads the list, its counts move, and igni mobile reads its asks again.
- **Taken either way.** An ask naming nobody, more than DocChain lists (over 1,000: the first 1,000 are told), or
  arriving while DocChain's extension is not uploaded is logged and taken; a failed write fails the call, and DocChain
  sends it again.

## `decided`: the run that asked is woken (SRV-6)

For each person the event names (the run's starter, through `field:started_by`), igni server delivers an event item
from DocChain's extension, the way a service delivers any item (`docs/service-identity.md` §15):

```json
{"producer": {"kind": "person", "id": "<the starter>"}, "kind": "event", "type": "approval_decided",
 "payload": {"document_id": "…", "slug": "…", "n": 1, "decision": {"seq": 3, "kind": "approve"}},
 "event_key": "approval_decided:<document_id>:<decision seq>"}
```

- It wakes the person's cloud VM, or reaches their desktop, whichever holds their events, as any item does.
- **An ask from one of the person's further spaces wakes that space** (`"producer": {"kind": "space", "id": …}`), whose
  run waits on it. DocChain's event does not say where an ask was raised, so igni in a further space records each ask
  it publishes before DocChain can decide it: `PUT /v1/me/docchain-asks/{slug}` with the space's own session, `204`,
  again a no-op. Only that session records (anything else is `403`), the space is the session's and never the
  request's, and the first space to record an ask keeps it (`409 {"error": "ask_recorded_elsewhere"}` for another).
  A decision for anybody else, on an ask no space recorded, or after the space is deleted wakes the person as above.
  igni server keeps the slug and the space for 31 days, past the longest an ask waits, and drops them with the space;
  the person's subject-access export includes them.
  A further space has its person's extensions, so DocChain's items reach it as they reach the person.
- **Once per decision.** The `event_key` keeps one item per person and ledger entry, however often it is sent.
  An approval and a later withdrawal are two items.
- **Only where to look.** igni in the VM reads the ask's decisions from DocChain itself, checks them, and acts on what
  it checked: the item carries ids, never a verdict to trust.
- A person who left the organisation, or who does not have DocChain's extension on, is not woken, and the event is not
  sent again for them.
