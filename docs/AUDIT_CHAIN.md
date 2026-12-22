# The audit trail's hash chain

Each audit trail — one per organisation, in its own database, and the deployment's own in the shared plane — is a
hash chain. Every event stores:

- `seq`: its place in the trail, 1, 2, 3 … with no gaps;
- `prev_hash`: the hash of the event before it (`0` × 64 for the first);
- `hash`: SHA-256 over a canonical encoding of the event's columns and `prev_hash` (`app/db/sql/audit_chain.py`,
  encoding version `igni-audit-v1`, frozen).

Writers of one trail are serialised by a transaction advisory lock, so two events never claim the same place.
Events written before the chain existed were chained in the order they happened (`occurred_at`, then `id`) by
migrations `0053_audit_chain` and `t0055_audit_chain`.

## Retention

Retention removes only the oldest events: everything up to the newest event older than the window. The removed
event's `seq` and `hash` are kept in `audit_checkpoints`, so the first kept event still links to something. A
checkpoint can be neither changed nor deleted (`audit_checkpoints_no_change`).

## Verifying

`GET /v1/portal/audit-events/verify` (organisation admin; **Compliance → Audit trail → Verify** in the portal)
walks the organisation's trail from its first event, or from the event after its last checkpoint, to its head. It
returns `intact`, the number of events checked, the head's `seq` and `hash`, and the first break:

| `reason` | What happened at `seq` |
|---|---|
| `missing` | No event with that `seq`: one was removed, or the trail does not start where its checkpoint says. |
| `relinked` | The event's `prev_hash` is not the hash of the event before it. |
| `altered` | The event's columns no longer give its `hash`. |

`GET /v1/portal/audit-events/export` carries `seq`, `prev_hash` and `hash` on every line, so an exported copy can be
checked the same way outside igni.

## What it proves, and what it does not

- **Proves:** no event between the start (or the last checkpoint) and the head was changed, inserted, reordered or
  removed since it was written — against anyone who cannot recompute the hashes from that point on.
- **Does not prove:** that the newest events were not removed, or that someone with the database owner's role did
  not rewrite the whole chain from some point and recompute every hash after it. Both are invisible from inside the
  database.
- **What closes that gap:** keep the head (`head_seq`, `head_hash`) outside the deployment — export the trail, or
  just the verify result, on a schedule into your SIEM or archive. A later head that does not extend the kept one
  shows a rewrite or a truncation.
