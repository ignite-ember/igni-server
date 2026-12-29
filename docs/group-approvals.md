# Group approvals: a group's settings reach its people's igni

When an agent in igni wants to make a call that needs a person's approval, igni asks. A group's approval settings say
how serious each ask is, how long it waits for a decision, where it is recorded, who decides it, from which seriousness
the decision has to be signed on a phone, and whether a run nobody is at waits for a phone. An org admin sets them on
the group, and every person in the group gets them in their pack.

**Status:** built (SRV-14): the settings, the portal's Approvals section, and the claim in a person's pack. An app's
and a space's VMs keep the app's own policy (`approvals` on the app); they do not get the group's settings yet.

## What the settings are

| Setting | What it does in igni |
|---|---|
| `tiers` | Ordered rules, each a permission category (`shell_execute`, `git_destructive`, …) or a `Tool` / `Tool(pattern)` rule, with a tier from 0 to 3. The first rule an ask matches gives its tier; no match, or 0, is tier 1. A tier only labels an ask: igni's rules still decide whether a call is asked at all. |
| `tiers[].ttl_seconds` | How long an ask the rule matches waits for a decision, in seconds: 60 (a minute) to 2592000 (30 days). igni declines an ask nobody decided in time: the call does not run, and the audit says it expired (igni-core CORE-7). None is igni's default: 24 hours when `docchain_project` is set, otherwise until it is answered. An ask no rule matches takes the default too. |
| `require_signed_from_tier` | From this tier up, a decision has to be signed on the approver's phone (1 to 3, or none). igni stamps each ask with it and lets the call run only on a signed decision. |
| `docchain_project` | The DocChain project igni publishes its asks to, so they can be decided from a phone or from DocChain. None: asks stay on the computer they were raised on. |
| `approvers` | Who decides those asks: people in the organisation, by user id. None: the person whose igni asked decides. |
| `remote` | `true`: an ask nobody at the computer can answer, a scheduled or unattended run's, waits for a decision from a phone instead of being refused (igni-core CORE-8). It waits only while the person whose igni asked has a phone set up, and until the ask expires. Needs `docchain_project`, where the phone decides it; without one it is refused (422). Default `false`. |

DocChain never lets the writer of a version decide it. A person's igni writes their asks as their agent, not as them
(`docs/service-identity.md` §9.3): DocChain records the agent, `app:agent-<user id>`, as the writer and the person as
whom it acts for. So the person may decide what their own igni asked, and the agent never decides its own ask. Named
approvers decide instead of the person, as named; the person is one of them only when the group names them too. From
`require_signed_from_tier` up, whoever decides signs on their phone.

## Setting them

| Call | Does |
|---|---|
| `GET /v1/portal/groups/{group_id}/approvals` | The group's settings; all empty when it has none. Org admin. |
| `PUT /v1/portal/groups/{group_id}/approvals` | Makes the group's settings these; all empty clears them. Org admin. Audited with the settings before and after. |

```json
PUT /v1/portal/groups/{group_id}/approvals
{"tiers": [{"match": "git_destructive", "tier": 3, "ttl_seconds": 3600}, {"match": "Bash(rm *)", "tier": 2},
           {"match": "shell_execute", "tier": 1}],
 "require_signed_from_tier": 2,
 "docchain_project": "<the project's id>",
 "remote": true,
 "approvers": ["<user id>", "<user id>"]}
```

`GET` and `PUT` answer with every setting, unset ones included: a rule's `ttl_seconds` as `null`, `remote` as `false`.

Every approver has to be an active member of the organisation, or the call is refused (422) naming who is not. The
portal sets them in the group's Approvals section.

## In a person's pack

Each person in the group gets the settings as the pack's `approvals` claim, signed with the rest of the pack, at igni's
next pack poll:

```json
"approvals": {"mode": "ask", "set_on": "group <group_id>",
              "tiers": [{"match": "git_destructive", "tier": 3, "ttl_seconds": 3600}, {"match": "Bash(rm *)", "tier": 2}],
              "require_signed_from_tier": 2, "docchain_project": "<the project's id>", "approvers": ["<user id>"],
              "remote": true}
```

`mode` is `ask`, which is what a person's igni does without the claim, so the settings change nothing else about how
it runs. A setting that is not set is left out: a rule without `ttl_seconds` has no such key, and `remote` appears only
when it is `true`, so a group that sets neither is signed exactly as before they existed. A group without settings leaves its people's pack, its signature and its
ETag as they were. An approver who is no longer an active member of the organisation is left out of the pack, so
nobody who left is asked to decide.

igni-core reads the claim as `ApprovalsPolicy` (its `src/igni_core/core/sandbox_approvals/schemas.py`), the same way for
a person's pack as for a VM's. Stamping an ask with its tier and its signing tier, and publishing it to the project, are
in igni-core's approvals branches (CORE-4 to CORE-6), not yet in a release.

## Where they are kept

`org_groups.approvals` holds the rules (with their `ttl_seconds`), the signing tier, the project and `remote` as JSON;
settings stored before a key existed read it as unset. It is set whenever any setting is,
approvers alone included, and null when the group has none. Who approves is `org_group_approvers`, one row a person,
because it names people:

- An erased account's rows go, and where they named an approver, the row stays without their name.
- A subject-access export lists the groups a person decides for (`group_approver_roles`), and the approvers they named
  by group and date, without who (`things_they_created.group_approvers`).
- A copied group gets the source's settings, approvers included. A deleted group takes its approvers with it.
