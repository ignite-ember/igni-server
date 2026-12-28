"""Approvals settings: an app's policy, a group's settings, and the pack claim that carries them to igni.

An app's approvals policy says how the tool calls in its VMs are approved
(igni-core `docs/design/sandbox-approvals.md`): `ask` (a connected client
approves), `rules` (the group's rules decide, nothing waits) or `sandbox`
(every call runs; igni's Bypass guard still stops a dangerous one). An org
admin sets it on the app; it holds for the app's spaces too.

A group's approval settings label and route its people's asks
(`docs/group-approvals.md`): the tier each ask is labelled with, from which
tier a decision has to be signed on a phone, the DocChain project asks are
published to, and who decides them. They never change whether a call is
asked; igni's rules still decide that.
"""

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.db.sql.models.org_app import ApprovalsMode

#: igni's permission rule, `Tool` or `Tool(pattern)`, as igni-core parses it
#: (`PermissionRule`); a permission category (`shell_execute`) has the same shape.
_RULE = re.compile(r'[A-Za-z_][A-Za-z0-9_:.-]*(?:\(.*\))?')

#: The highest tier. A rule may say 0, which igni reads as 1: an ask is never tier 0.
TIER_MAX = 3
#: At most this many tier rules in a group.
MAX_TIER_RULES = 100
#: At most this many approvers in a group.
MAX_APPROVERS = 50


class TierRule(BaseModel):
    """One tier rule: the asks it matches are labelled with its tier (igni-core `TierRule`).

    `match` is a permission category (`shell_execute`, `git_destructive`,
    …) or a `Tool` / `Tool(pattern)` rule written as igni's permission rules
    are. The first rule that matches an ask gives its tier.
    """

    model_config = ConfigDict(extra='forbid', frozen=True)

    match: str = Field(max_length=300)
    tier: int = Field(ge=0, le=TIER_MAX, strict=True)

    @field_validator('match')
    @classmethod
    def _a_rule(cls, value: str) -> str:
        value = value.strip()
        if value != '*' and not _RULE.fullmatch(value):
            raise ValueError("expected a permission category, 'Tool' or 'Tool(pattern)'")
        return value


class GroupApprovalRules(BaseModel):
    """A group's approval settings besides who approves; stored as JSON in `org_groups.approvals`."""

    model_config = ConfigDict(extra='forbid', frozen=True)

    #: The tier rules, in order; the first that matches an ask gives its tier.
    tiers: list[TierRule] = Field(default_factory=list, max_length=MAX_TIER_RULES)
    #: From which tier a decision has to be signed on the person's phone; none is never.
    require_signed_from_tier: int | None = Field(default=None, ge=1, le=TIER_MAX, strict=True)
    #: The DocChain project the group's people's asks are published to; none publishes nothing.
    docchain_project: str | None = Field(default=None, max_length=200)

    @field_validator('docchain_project', mode='before')
    @classmethod
    def _a_project(cls, value: object) -> object:
        """Trimmed; an empty one is none."""
        if isinstance(value, str):
            return value.strip() or None
        return value


class GroupApprovals(GroupApprovalRules):
    """A group's approval settings, as an org admin reads and sets them (`/v1/portal/groups/{group_id}/approvals`)."""

    #: Who decides the asks of the group's people: user ids of people in the
    #: organisation, kept once each in user-id order. DocChain never lets the writer
    #: of a version decide it, so a person's own asks need somebody else here.
    approvers: list[str] = Field(default_factory=list, max_length=MAX_APPROVERS)

    @field_validator('approvers')
    @classmethod
    def _people(cls, value: list[str]) -> list[str]:
        """Trimmed, each once, in user-id order; an empty one is refused."""
        people = {person.strip() for person in value}
        if '' in people:
            raise ValueError('an approver is a user id')
        return sorted(people)

    @property
    def is_empty(self) -> bool:
        """Nothing set: the group has no approval settings."""
        return not (self.tiers or self.require_signed_from_tier or self.docchain_project or self.approvers)

    def rules(self) -> GroupApprovalRules:
        """What is stored on the group itself."""
        return GroupApprovalRules(
            tiers=self.tiers,
            require_signed_from_tier=self.require_signed_from_tier,
            docchain_project=self.docchain_project,
        )

    @classmethod
    def of(cls, rules: GroupApprovalRules | None, approvers: list[str]) -> 'GroupApprovals':
        """The settings stored as *rules* on the group and *approvers* beside it."""
        rules = rules or GroupApprovalRules()
        return cls(
            tiers=rules.tiers,
            require_signed_from_tier=rules.require_signed_from_tier,
            docchain_project=rules.docchain_project,
            approvers=approvers,
        )


def _unset(value: object) -> bool:
    return value is None


class PackApprovals(BaseModel):
    """The `approvals` claim of a pack: an app's or a space's VM policy, or a person's group's settings.

    igni-core reads it as `ApprovalsPolicy` (`core/sandbox_approvals/schemas.py`).
    A machine's pack carries only `mode` and `set_on`. A person's carries
    their group's settings, with mode `ask`, so nothing else about how their
    igni runs changes. Each setting is left out of every dump while unset,
    so an app's claim, its signature and its ETag are what they were.
    """

    mode: ApprovalsMode
    #: Who set it, for igni's audit: `app <app_id>` or `group <group_id>`.
    set_on: str
    tiers: list[TierRule] | None = Field(default=None, exclude_if=_unset)
    require_signed_from_tier: int | None = Field(default=None, exclude_if=_unset)
    docchain_project: str | None = Field(default=None, exclude_if=_unset)
    approvers: list[str] | None = Field(default=None, exclude_if=_unset)


class AppApprovals(BaseModel):
    """An app's approvals policy, as its org admin set it."""

    approvals: ApprovalsMode
