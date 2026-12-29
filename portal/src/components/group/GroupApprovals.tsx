import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import client from "../../api/client";
import { refusalOf } from "../../api/refusal";
import type {
  ApprovalTierRule,
  GroupApprovalSettings,
  TeamMemberList,
} from "../../types";
import { Button } from "../../ui/Button";
import { Callout } from "../../ui/Callout";
import { Field } from "../../ui/Field";
import { Icon } from "../../ui/Icon";
import { Select, TextInput } from "../../ui/inputs";
import { SavedTick } from "../../ui/SavedTick";
import { useSavedFlash } from "../../ui/useSavedFlash";
import {
  NO_APPROVAL_SETTINGS,
  settingsToSave,
  WAITS,
  waitLabel,
} from "./approvalSettings";

const NEVER = "never";
const DEFAULT_WAIT = "default";
const REFUSE = "refuse";
const PHONE = "phone";
const TIERS = [0, 1, 2, 3];

/**
 * A group's approval settings (docs/group-approvals.md): the tier each
 * agent request is labelled with and how long it waits, from which tier a
 * decision is signed on a phone, the DocChain project requests go to, who
 * decides them, and whether a run nobody is at waits for a phone. Edited
 * together and saved with one button, since a project with nobody to
 * decide is only half a setting. Each person's igni gets them at its next
 * check.
 */
export function GroupApprovals({ groupId }: { groupId: string }) {
  const queryClient = useQueryClient();
  const [saved, flash] = useSavedFlash();
  const settings = useQuery({
    queryKey: ["group-approvals", groupId],
    queryFn: () =>
      client
        .get<GroupApprovalSettings>(`/portal/groups/${groupId}/approvals`)
        .then((r) => r.data),
  });
  const team = useQuery({
    queryKey: ["team-members-select"],
    queryFn: () =>
      client.get<TeamMemberList>("/portal/team").then((r) => r.data),
  });
  const [draft, setDraft] = useState<GroupApprovalSettings | null>(null);
  const shown = draft ?? settings.data ?? NO_APPROVAL_SETTINGS;

  const save = useMutation({
    mutationFn: (next: GroupApprovalSettings) =>
      client
        .put<GroupApprovalSettings>(`/portal/groups/${groupId}/approvals`, next)
        .then((r) => r.data),
    onSuccess: (stored) => {
      queryClient.setQueryData(["group-approvals", groupId], stored);
      setDraft(null);
      flash();
    },
  });

  if (settings.isPending) return <p className="help-line">Loading…</p>;
  if (settings.isError) {
    return (
      <p className="ui-error" role="alert">
        {refusalOf(
          settings.error,
          "Failed to load the group's approval settings",
        )}
      </p>
    );
  }

  const edit = (change: Partial<GroupApprovalSettings>) =>
    setDraft({ ...shown, ...change });
  const editRule = (index: number, change: Partial<ApprovalTierRule>) =>
    edit({
      tiers: shown.tiers.map((rule, i) =>
        i === index ? { ...rule, ...change } : rule,
      ),
    });

  const people = (team.data?.members ?? []).filter(
    (member) => member.status === "active",
  );
  const nameOf = (userId: string) => {
    const person = people.find((member) => member.user_id === userId);
    return person ? person.full_name || person.email : userId;
  };
  const addable = people.filter(
    (member) => !shown.approvers.includes(member.user_id),
  );
  const hasProject = Boolean(shown.docchain_project?.trim());
  const nobodyDecides = hasProject && shown.approvers.length === 0;
  // What a rule without its own wait gets from igni: 24 hours once requests go to DocChain.
  const defaultWait = hasProject ? "24 hours" : "no limit";

  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(settingsToSave(shown));
      }}
    >
      <Field
        label="DocChain project"
        hint="Requests go here, so they can be decided from a phone. Empty keeps them on the computer they were made on."
      >
        <TextInput
          value={shown.docchain_project ?? ""}
          onChange={(event) => edit({ docchain_project: event.target.value })}
          placeholder="The project's id"
        />
      </Field>

      <div
        className="ui-field"
        role="group"
        aria-labelledby={`${groupId}-approvers`}
      >
        <span className="ui-label" id={`${groupId}-approvers`}>
          Who decides
        </span>
        {shown.approvers.length === 0 ? (
          <p className="help-line">Nobody yet.</p>
        ) : (
          <ul className="approver-list" aria-label="Approvers">
            {shown.approvers.map((userId) => (
              <li key={userId}>
                <span>{nameOf(userId)}</span>
                <Button
                  type="button"
                  variant="icon"
                  size="sm"
                  label={`Remove ${nameOf(userId)}`}
                  icon={<Icon name="trash" />}
                  onClick={() =>
                    edit({
                      approvers: shown.approvers.filter((id) => id !== userId),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {addable.length > 0 && (
          <Select
            aria-label="Add an approver"
            value=""
            onChange={(event) => {
              if (event.target.value)
                edit({
                  approvers: [...shown.approvers, event.target.value].sort(),
                });
            }}
          >
            <option value="">Add an approver…</option>
            {addable.map((member) => (
              <option key={member.user_id} value={member.user_id}>
                {member.full_name || member.email}
              </option>
            ))}
          </Select>
        )}
      </div>

      {nobodyDecides && (
        <Callout>
          Nobody is named to decide, so each person decides what their own igni
          asks.
        </Callout>
      )}

      <Field
        label="Signed on a phone"
        hint="From this tier up, a decision has to be signed on the approver's phone."
      >
        <Select
          aria-label="Signed on a phone"
          value={
            shown.require_signed_from_tier === null
              ? NEVER
              : String(shown.require_signed_from_tier)
          }
          onChange={(event) =>
            edit({
              require_signed_from_tier:
                event.target.value === NEVER
                  ? null
                  : Number(event.target.value),
            })
          }
        >
          <option value={NEVER}>Never</option>
          <option value="1">Tier 1 and up</option>
          <option value="2">Tier 2 and up</option>
          <option value="3">Tier 3</option>
        </Select>
      </Field>

      <Field
        label="When nobody is at the computer"
        hint={
          hasProject
            ? "A scheduled or unattended run's request. It can wait for a decision from a phone, while the person has one set up, until the request expires."
            : "A scheduled or unattended run's request is refused. Waiting for a phone needs a DocChain project."
        }
      >
        <Select
          aria-label="When nobody is at the computer"
          value={hasProject && shown.remote ? PHONE : REFUSE}
          disabled={!hasProject}
          onChange={(event) => edit({ remote: event.target.value === PHONE })}
        >
          <option value={REFUSE}>Refuse the request</option>
          <option value={PHONE}>Wait for a decision from a phone</option>
        </Select>
      </Field>

      <div
        className="ui-field"
        role="group"
        aria-labelledby={`${groupId}-tiers`}
      >
        <span className="ui-label" id={`${groupId}-tiers`}>
          Tiers
        </span>
        <p className="ui-hint">
          The first rule a request matches gives its tier; no match is tier 1. A
          rule is a permission category such as shell_execute, or a tool such as
          Bash(rm *). Tiers only label requests: igni&apos;s rules still decide
          what is asked. A request nobody decides within its rule&apos;s wait
          is declined.
        </p>
        {shown.tiers.map((rule, index) => (
          <div key={index} className="tier-rule-row">
            <TextInput
              aria-label={`Rule ${index + 1}`}
              value={rule.match}
              onChange={(event) =>
                editRule(index, { match: event.target.value })
              }
              mono
            />
            <Select
              aria-label={`Tier of rule ${index + 1}`}
              value={String(rule.tier)}
              onChange={(event) =>
                editRule(index, { tier: Number(event.target.value) })
              }
            >
              {TIERS.map((tier) => (
                <option key={tier} value={String(tier)}>
                  Tier {tier}
                </option>
              ))}
            </Select>
            <Select
              aria-label={`How long rule ${index + 1}'s requests wait`}
              value={
                rule.ttl_seconds == null
                  ? DEFAULT_WAIT
                  : String(rule.ttl_seconds)
              }
              onChange={(event) =>
                editRule(index, {
                  ttl_seconds:
                    event.target.value === DEFAULT_WAIT
                      ? null
                      : Number(event.target.value),
                })
              }
            >
              <option value={DEFAULT_WAIT}>Waits {defaultWait}</option>
              {(rule.ttl_seconds == null || WAITS.includes(rule.ttl_seconds)
                ? WAITS
                : [...WAITS, rule.ttl_seconds].sort((a, b) => a - b)
              ).map((seconds) => (
                <option key={seconds} value={String(seconds)}>
                  Waits {waitLabel(seconds)}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="icon"
              size="sm"
              label={`Remove rule ${index + 1}`}
              icon={<Icon name="trash" />}
              onClick={() =>
                edit({ tiers: shown.tiers.filter((_, i) => i !== index) })
              }
            />
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            icon={<Icon name="plus" />}
            onClick={() =>
              edit({
                tiers: [...shown.tiers, { match: "", tier: 1, ttl_seconds: null }],
              })
            }
          >
            Add a rule
          </Button>
        </div>
      </div>

      <div className="form-actions">
        <SavedTick shown={saved} />
        {draft !== null && (
          <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
            Discard changes
          </Button>
        )}
        <Button type="submit" disabled={draft === null} busy={save.isPending}>
          Save approvals
        </Button>
      </div>
      {save.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(save.error, "Failed to save the approval settings")}
        </p>
      )}
    </form>
  );
}
