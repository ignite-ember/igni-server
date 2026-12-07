"""An app's approvals policy: how the tool calls in its VMs are approved.

igni-core `docs/design/sandbox-approvals.md`: `ask` (a connected client
approves), `rules` (the group's rules decide, nothing waits) or `sandbox`
(every call runs; igni's Bypass guard still stops a dangerous one). An org
admin sets it on the app; it holds for the app's spaces too.
"""

from pydantic import BaseModel

from app.db.sql.models.org_app import ApprovalsMode


class PackApprovals(BaseModel):
    """The `approvals` claim of the pack an app's or a space's VM gets."""

    mode: ApprovalsMode
    #: Who set it, for igni's audit: `app <app_id>`.
    set_on: str


class AppApprovals(BaseModel):
    """An app's approvals policy, as its org admin set it."""

    approvals: ApprovalsMode
