"""The facts each route adds to its audit row's `detail`.

`audit_events.detail` is retained for the whole window (F90), so every
key that lands in it is written down here rather than agreed between a
dict literal and whoever reads the row. Never a request body (F83): only
small, deliberate facts.
"""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.api.base_v1.schema.producer_events import NotHandledEvent
from app.db.sql.schemas.budget_period import BudgetPeriod
from app.services.ai.model_settings import ModelSettings


class AppRegisteredAudit(BaseModel):
    app: str
    thumbprint: str


class KeysReplacedAudit(BaseModel):
    thumbprint: str


class AppDiscardedAudit(BaseModel):
    why: Literal['discarded'] = 'discarded'
    #: Where the VM's erasure stands; null when it never existed.
    erasure: str | None
    fresh_app: str | None


class AppGroupSetAudit(BaseModel):
    #: The group the app is now in; null for none.
    group_id: str | None


class GroupExtensionSetAudit(BaseModel):
    extension: str
    enabled: bool


class ClientDecisionAudit(BaseModel):
    client: str
    decision: str
    thumbprint: str


class OrganisationExtensionDecisionAudit(BaseModel):
    """An organisation approving or revoking an extension for itself."""

    org_id: str
    organisation: str
    client: str
    extension: str | None
    decision: str


class HeldUpdateDecisionAudit(BaseModel):
    client: str
    decision: str
    extension: str
    version: str
    sha256: str
    approved_version: str | None
    #: The grants the held version adds, as the review shows them.
    added: list[str]


class AuditExportAudit(BaseModel):
    """Counts, never the rows: the trail must not hold a copy of itself."""

    exported: int
    since: str | None


class VolumeGrownAudit(BaseModel):
    gib: int


class ExportRequestedAudit(BaseModel):
    person: str
    incarnation: str


class LegalHoldAudit(BaseModel):
    reason: str


class ErasureDoneAudit(BaseModel):
    """The gateway erased a removed incarnation's VM: the feed's own row, not a request's."""

    incarnation: str
    #: When the erasure was due, ISO 8601; null when a legal hold had stopped it.
    erase_at: str | None
    why: Literal['erased'] = 'erased'
    by_client: str
    #: What the node answered, part by part (bounded by `ErasureDoneBody`).
    summary: dict[str, Any]


class MemberVmDiscardedAudit(BaseModel):
    why: Literal['discarded'] = 'discarded'
    incarnation: str | None


class VmProfileSavedAudit(BaseModel):
    name: str
    version: str
    internet: bool
    #: The host names its VMs may reach, as saved: a security grant like `internet`.
    egress_hosts: list[str] = Field(default_factory=list)
    #: Whether its apps' and spaces' VMs run Docker (root inside the VM): a security grant like `internet`.
    docker: bool = False
    #: Whether the people using its workspaces may open a terminal: a security grant like `internet`.
    terminal: bool = False
    #: Whether they may browse and read its files.
    files: bool = True


class VmProfileAssignedAudit(BaseModel):
    vm_profile_id: str | None


class GroupSpaceProfilesAudit(BaseModel):
    """A group's spaces settings as saved: the further profiles its people may pick, and the limit."""

    space_profile_ids: list[str]
    max_spaces: int


class SecretSetAudit(BaseModel):
    """A secret stored or its value replaced: where and by what name, never the value."""

    scope: str
    scope_id: str
    name: str
    #: False when it replaced the value of one already there.
    created: bool
    #: For a sealed one: the services that may use it, and the systems it may be used with.
    sealed: bool = Field(default=False, exclude_if=lambda sealed: not sealed)
    services: list[str] = Field(default_factory=list, exclude_if=lambda services: not services)
    addresses: list[str] = Field(default_factory=list, exclude_if=lambda addresses: not addresses)


class SecretLockAudit(BaseModel):
    """A secret locked against the levels below it, or unlocked."""

    scope: str
    scope_id: str
    name: str
    locked: bool


class SealedOnlyAudit(BaseModel):
    """Whether a level takes sealed secrets only."""

    scope: str
    scope_id: str
    sealed_only: bool


class SecretRemovedAudit(BaseModel):
    """A secret removed: where and by what name."""

    scope: str
    scope_id: str
    name: str


class ModelSettingsAudit(BaseModel):
    """A connection's per-model settings set: each model's name and values, never a secret."""

    model_settings: list[ModelSettings]


class SecretsReadAudit(BaseModel):
    """A VM read its merged secrets: which producer, and the names it got, never a value."""

    producer: str
    producer_id: str
    names: list[str]


class Change(BaseModel):
    """A setting's value before and after, as `{"from": …, "to": …}`."""

    model_config = ConfigDict(serialize_by_alias=True, populate_by_name=True)

    was: str = Field(alias='from')
    now: str = Field(alias='to')


class PathsChange(BaseModel):
    """A list setting before and after, as `{"from": [...], "to": [...]}`."""

    model_config = ConfigDict(serialize_by_alias=True, populate_by_name=True)

    was: list[str] = Field(alias='from')
    now: list[str] = Field(alias='to')


class ProfilePrivilegedPathsAudit(BaseModel):
    """A VM profile's privileged paths, changed: what its layer may change in every workspace given it (§12.5)."""

    privileged_paths: PathsChange


class ModelBudgetAudit(BaseModel):
    """One model's usage budget for one period as the change left it; both limits null when it was removed."""

    model: str
    period: BudgetPeriod
    max_tokens: int | None
    max_requests: int | None


class AppApprovalsSetAudit(BaseModel):
    """An app's approvals policy, changed: how its VMs' tool calls are approved (`ask`, `rules`, `sandbox`)."""

    approvals: Change


class AppUserModesSetAudit(BaseModel):
    """The modes besides Ask an app's users may switch to, changed: a list of igni-core mode names."""

    user_modes: PathsChange


class GroupModeChangedAudit(BaseModel):
    """Where igni runs for a group's people, changed (`local`, `cloud`, `local_and_cloud`)."""

    mode: Change


class GroupUncheckedChangedAudit(BaseModel):
    """Whether a group's people may use igni's `unchecked` mode (no checks at all), changed."""

    allow_unchecked: Change


class GroupApprovalsSetAudit(BaseModel):
    """A group's approval settings, changed (`docs/group-approvals.md`): all of them, as JSON, before and after."""

    approvals: Change


class EventsOwnerSetAudit(BaseModel):
    """Which side pulls a person's service events: their desktop (`local`) or their cloud VM (`cloud`)."""

    events_owner: Change


class SpaceMadeAudit(BaseModel):
    """A person made a further space of their own: its name and the profile they picked."""

    space_name: str
    profile_id: str


class SpaceChangedAudit(BaseModel):
    """A person renamed one of their spaces, repicked its profile, or both: each that changed."""

    space_name: Change | None = None
    profile_id: Change | None = None


class SpaceDeletedAudit(BaseModel):
    """A person deleted one of their further spaces: the name it had, and the profile it ran on."""

    space_name: str
    profile_id: str


class SpaceErasedAudit(BaseModel):
    """An admin erased a person's further space: whose it was, its name, and the profile it ran on."""

    person: str
    space_name: str
    profile_id: str


class VmProfileDecisionAudit(BaseModel):
    subject: str
    state: str
    version: str
    packages_version: str
    #: Whether the decision grants (or refuses) the internet: a security grant (§12.4).
    internet: bool
    #: Whether it grants (or refuses) the terminal to the people using the app.
    terminal: bool = False
    profile_id: str | None


class VmProfileAskedAudit(BaseModel):
    app_id: str
    version: str
    packages_version: str
    internet: bool
    terminal: bool = False
    changed: bool
    state: str


class KeepAwakeAudit(BaseModel):
    """A keep-awake window was held or given up: whose VM, and until when."""

    producer_kind: Literal['app', 'space']
    producer_id: str
    #: When the window ends; null when it was given up.
    until: datetime | None = None
    #: True when the window was held, false when it was given up.
    held: bool


class TokenGrantAudit(BaseModel):
    grant: Literal['api_key'] = 'api_key'


class VmSignInAudit(BaseModel):
    """A person's VM signed in: by the person, or for a scheduled task (`occasion`)."""

    grant: Literal['vm_sign_in'] = 'vm_sign_in'
    occasion: str | None = None


class VmSignInSpaceAudit(BaseModel):
    """The person's own further space whose VM was signed in (§17.7)."""

    space_id: str


class ItemDeliveredAudit(BaseModel):
    producer: str
    kind: str
    type: str
    thread: str | None
    attachments: list[str]


class AttachmentUploadedAudit(BaseModel):
    filename: str
    size: int


class EventsNotHandledAudit(BaseModel):
    not_handled: list[NotHandledEvent]


class EventsFailedAudit(BaseModel):
    event_ids: list[str]
    reason: str


class VmCommandAudit(BaseModel):
    producer: str
    org: str


class VmJobAudit(BaseModel):
    scope: str
    scope_id: str | None
    organisations: int


class VmCredentialPickedUpAudit(BaseModel):
    producer: str
    org: str


class NodeRegisteredAudit(BaseModel):
    """The address prompts will now go to; never the node's api_key.

    The principal is named because these routes authenticate with a
    shared node token, so `actor_user_id` is null: "the node token did
    this" is the whole of what can be said.
    """

    principal: Literal['node-token'] = 'node-token'
    node_id: str
    base_url: str
    models: list[str]
    replaced: bool


class NodeRemovedAudit(BaseModel):
    principal: Literal['node-token'] = 'node-token'
    node_id: str


class DecisionRelayedAudit(BaseModel):
    """One decision relayed to Laya: who asked and how it went; never the texts or the scores."""

    route: Literal['predict', 'decide']
    #: `person`, `app` or `space`.
    producer: str
    #: The checkpoints asked, or that Laya routed to; empty when it did not answer.
    checkpoints: list[str]
    questions: int
    contexts: int
    latency_ms: float
    #: The status the decisions service answered, or the relay's own 503.
    status: int
    #: Replicas asked before that answer.
    attempts: int


class DeviceRegisteredAudit(BaseModel):
    """A phone registered: how it attested, where its keys live, and each key's `kid`."""

    platform: str
    attestation: str
    attested: bool
    security_level: str
    quick_kid: str
    strong_kid: str


class DeviceRefusedAudit(BaseModel):
    """A phone's registration refused, and why: a refused attestation is what an auditor looks for."""

    platform: str
    attestation: str
    error: str
    detail: str


class DeviceRevokedAudit(BaseModel):
    """A phone revoked: its keys verify nothing from now on."""

    platform: str
    name: str


class DevicePushTokenAudit(BaseModel):
    """A phone gave a new push token for igni's push relay. Which push service, never the token."""

    provider: str
    environment: str | None


class DeviceRevokedByAdminAudit(DeviceRevokedAudit):
    """A phone an organisation's admin revoked, and whose it was."""

    user_id: str


class FunctionAudit(BaseModel):
    """A function package uploaded or deleted."""

    name: str
    action: str
    sha256: str | None = None


class FunctionRulesAudit(BaseModel):
    """What an admin decided about every function of a service: stopped or not, or the addresses it may reach."""

    stopped: bool | None = None
    addresses: list[str] | None = None
