# Enforcing the awake-time quota: igni server → Fleet gateway (Fleet 0.1.23)

The contract is Fleet's (`docs/design/awake-quota-enforcement.md` and `crates/gateway/src/awake_quota.rs` in
igni__cloudvm, merged in PR #80). This is igni server's side of it.

## What igni server decides

- **The allowance in effect** is the smaller of the super admin's ceiling (`PUT /v1/portal/orgs/{org_id}/vm-quota`)
  — or, without one, the server's default (`PUT /v1/portal/awake-allowance`) — and the organisation's own allowance
  (`PUT /v1/portal/orgs/{org_id}/vm-quota/own`, at most the ceiling). Null everywhere is unlimited, and an
  organisation with no allowance is never listed.
- After every accepted `POST /v1/platform/awake-time` and every change to an allowance, the month's awake
  VM-seconds (the same total the portal shows) are compared with it. At or above it, the organisation is over for
  that month (`org_vm_quotas.exhausted_month`); a raised allowance takes it off at once.
- Admins are notified once a month at 80% and once at 100% (`kind: awake_allowance`).

## The route the gateway reads

`GET /v1/platform/awake-quota` (platform token), every 60 s on every gateway instance:

```json
{
  "over": [
    {"org_id": "…", "until": "2027-01-01T00:00:00Z", "message": "Acme has used its 500 awake VM-hours for December 2026; ask an organisation admin to raise it."}
  ]
}
```

- `over`: every organisation over this month's allowance; empty when nobody is.
- `until`: the start of the next calendar month, UTC — the gateway stops refusing at that instant by itself.
- `message`: the sentence a person is shown (the gateway uses at most 200 characters; igni server sends at most 200).

## What the gateway does (Fleet's side, for reference)

- A wake that would start or resume a VM of a listed organisation is refused with `awake_quota` (403, WebSocket
  close 1008); commands and events wait at igni server for the next allowed wake.
- A VM already awake is never refused or stopped; the gateway's own background work is not refused.
- A list older than 15 minutes, or a 404 from an older igni server, is not enforced.
