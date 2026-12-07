"""An app's and a space's approvals policy: how the tool calls in their VMs are approved.

igni-core `docs/design/sandbox-approvals.md`: `ask` (a connected client
approves), `rules` (the group's rules decide, nothing waits) or `sandbox`
(every call runs; igni's Bypass guard still stops a dangerous one). An org
admin sets the app's; the app may set a space's, never looser than its own.
"""

from pydantic import BaseModel, Field

from app.db.sql.models.org_app import ApprovalsMode


class PackApprovals(BaseModel):
    """The `approvals` claim of the pack an app's or a space's VM gets: the policy in effect there."""

    mode: ApprovalsMode
    #: Who set it, for igni's audit: `app <app_id>` or `space <space_id> of app <app_id>`.
    set_on: str
    #: Seconds a call igni's guard stops waits for a client before it is declined; null waits for ever.
    guard_wait_seconds: int | None


class AppApprovals(BaseModel):
    """An app's approvals policy, as its org admin set it."""

    approvals: ApprovalsMode
    #: Seconds a call igni's guard stops waits for a client under `rules` or `sandbox`; null waits for ever.
    guard_wait_seconds: int | None


class SpaceApprovalsRequest(BaseModel):
    """The app setting one of its spaces' policy; null goes back to the app's."""

    approvals: ApprovalsMode | None = Field(description="`ask`, `rules` or `sandbox`; null follows the app's policy")


class SpaceApprovals(BaseModel):
    """A space's approvals policy: its own, its app's, and the one in effect in its VM."""

    #: The space's own, as the app set it; null follows the app's.
    approvals: ApprovalsMode | None
    #: The app's, as its org admin set it: the loosest a space may be.
    app_approvals: ApprovalsMode
    #: What the space's VM runs with: the stricter of the two.
    effective: ApprovalsMode
    guard_wait_seconds: int | None
