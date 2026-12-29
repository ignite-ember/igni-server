# Group approvals: a group's settings reach its people's igni

When an agent in igni wants to make a call that needs a person's approval, igni asks. A group's approval settings say
how serious each ask is, where it is recorded, who decides it, and from which seriousness the decision has to be
signed on a phone. An org admin sets them on the group, and every person in the group gets them in their pack.

**Status:** built (SRV-14): the settings, the portal's Approvals section, and the claim in a person's pack. An app's
and a space's VMs keep the app's own policy (`approvals` on the app); they do not get the group's settings yet.

## What the settings are

| Setting | What it does in igni |
|---|---|
| `tiers` | Ordered rules, each a permission category (`shell_execute`, `git_destructive`, …) or a `Tool` / `Tool(pattern)` rule, with a tier from 0 to 3. The first rule an ask matches gives its tier; no match, or 0, is tier 1. A tier only labels an ask: igni's rules still decide whether a call is asked at all. |
| `require_signed_from_tier` | From this tier up, a decision has to be signed on the approver's phone (1 to 3, or none). igni stamps each ask with it and lets the call run only on a signed decision. |
| `docchain_project` | The DocChain project igni publishes its asks to, so they can be decided from a phone or from DocChain. None: asks stay on the computer they were raised on. |
| `approvers` | Who decides those asks: people in the organisation, by user id. None: the person whose igni asked decides. |

DocChain never lets the writer of a version decide it. A person's igni writes their asks as their agent, not as them
(`docs/service-identity.md` §9.3): DocChain records the agent, `app:agent-<user id>`, as the writer and the person as
whom it acts for. So the person may decide what their own igni asked, and the agent never decides its own ask. Named
approvers decide instead of the person, as named; the person is one of them only when the group names them too. From
`require_signed_from_tier` up, whoever decides signs on their phone.

The person's igni checks that signature itself before the call runs, against the decider's active phone keys from
`GET /v1/directory/people/{user_id}/device-keys` ([devices.md](devices.md)). With their own session it reads only
their own keys and those of the active approvers their group names, which are the only decisions on their asks it acts
on; anyone else's is answered as a non-member's.

## Setting them

| Call | Does |
|---|---|
| `GET /v1/portal/groups/{group_id}/approvals` | The group's settings; all empty when it has none. Org admin. |
| `PUT /v1/portal/groups/{group_id}/approvals` | Makes the group's settings these; all empty clears them. Org admin. Audited with the settings before and after. |

```json
PUT /v1/portal/groups/{group_id}/approvals
{"tiers": [{"match": "git_destructive", "tier": 3}, {"match": "Bash(rm *)", "tier": 2}, {"match": "shell_execute", "tier": 1}],
 "require_signed_from_tier": 2,
 "docchain_project": "<the project's id>",
 "approvers": ["<user id>", "<user id>"]}
```

Every approver has to be an active member of the organisation, or the call is refused (422) naming who is not. The
portal sets them in the group's Approvals section.

## In a person's pack

Each person in the group gets the settings as the pack's `approvals` claim, signed with the rest of the pack, at igni's
next pack poll:

```json
"approvals": {"mode": "ask", "set_on": "group <group_id>", "tiers": [...], "require_signed_from_tier": 2,
              "docchain_project": "<the project's id>", "approvers": ["<user id>"]}
```

`mode` is `ask`, which is what a person's igni does without the claim, so the settings change nothing else about how
it runs. A setting that is not set is left out. A group without settings leaves its people's pack, its signature and its
ETag as they were. An approver who is no longer an active member of the organisation is left out of the pack, so
nobody who left is asked to decide.

igni-core reads the claim as `ApprovalsPolicy` (its `src/igni_core/core/sandbox_approvals/schemas.py`), the same way for
a person's pack as for a VM's. Stamping an ask with its tier and its signing tier, and publishing it to the project, are
in igni-core's approvals branches (CORE-4 to CORE-6, and CORE-11 for checking the signature), not yet in a release.

## Where they are kept

`org_groups.approvals` holds the rules, the signing tier and the project as JSON. It is set whenever any setting is,
approvers alone included, and null when the group has none. Who approves is `org_group_approvers`, one row a person,
because it names people:

- An erased account's rows go, and where they named an approver, the row stays without their name.
- A subject-access export lists the groups a person decides for (`group_approver_roles`), and the approvers they named
  by group and date, without who (`things_they_created.group_approvers`).
- A copied group gets the source's settings, approvers included. A deleted group takes its approvers with it.
