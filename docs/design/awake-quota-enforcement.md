# Enforcing the awake allowance: igni server → Fleet gateway

Until now awake time was reported only (`crates/gateway/src/awake.rs`: "nothing here, and nothing in igni server,
refuses a wake for it"). From igni server 0.19 the server decides, per organisation and calendar month, whether the
allowance is used up; the gateway refuses that organisation's **new** wakes until it is not.

## What igni server does

- **Allowance in effect** = the smaller of the super admin's ceiling (`PUT /v1/portal/orgs/{org_id}/vm-quota`) — or,
  without one, the server's default (`PUT /v1/portal/awake-allowance`) — and the organisation's own allowance, which
  its admins set (`PUT /v1/portal/orgs/{org_id}/vm-quota/own`, at most the ceiling). Null everywhere is unlimited.
- After every accepted `POST /v1/platform/awake-time` and every change to an allowance, it compares the month's
  awake VM-seconds with the allowance. At or above it, the organisation is **refused** for that month
  (`org_vm_quotas.exhausted_month`); a raised allowance clears it at once.
- Admins are notified once per month at 80% and once at 100% (`kind: awake_allowance`).

## The signal the gateway reads

```
GET /v1/platform/awake-refused            (platform token)
→ 200 {"month": "2026-12", "org_ids": ["<org id>", …]}
→ 401 not a platform token; 404 an older igni server (no enforcement: wake as before)
```

- `month` is the server's current UTC month (`YYYY-MM`); the list holds for that month only. When the gateway's own
  UTC month differs from `month` (a month just turned), it treats the list as empty until the next read.
- Poll it every 60 s (with `awake_report`'s instance is fine), and keep the last good answer while igni server is
  unreachable. Never refuse on a stale answer older than 10 minutes: fail open, as the quota is a budget, not a
  security control.

## What the gateway does with it

- A **new wake** (a cold start, a restore of a suspended VM, a resume of a paused one that was put away) for a
  producer whose organisation is listed is refused with HTTP 429 and the reason
  `awake allowance for <month> is used up; ask your organisation's admin` (an app's `wake` answers the same; a person's
  client shows it). A queued wake for such an organisation is dropped with the same reason.
- **Running VMs are not stopped.** A VM already awake keeps running until it idles and is paused or suspended as
  usual; its awake time is still measured and reported, so the month's total may go a little past the allowance.
- A keep-awake window (`keep_awake_until`) does not override a refusal for a new wake, and does not stop a VM already
  awake.
- Super admins' and the gateway's own operations (layer builds, warm bases, erasure) are never refused.

## Tests owed on the Fleet side

- the list read, cached and refreshed; 404 means no enforcement; an unreachable server keeps the last answer for at
  most 10 minutes, then fails open;
- a new wake of a listed organisation answers 429 with the reason; a running VM is untouched; another organisation
  wakes;
- a month boundary: a list for last month refuses nothing.
