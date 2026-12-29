"""What one person authored, owned, registered or decided: `ThingsTheyCreated` and its rows.

One row model per statement in `CreatedThingsDB.things_they_created`,
its fields exactly the statement's columns in the same order (see
`SubjectRow`).

Just over 300 lines, and kept whole: it is 28 row models for the one
read, and splitting them would part rows that one statement group returns.
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, JsonValue

from app.db.sql.schemas.subject_access import SubjectRow


class CreatedGroupRow(SubjectRow):
    """`org_groups` they created."""

    id: str
    org_id: str
    name: str
    created_at: datetime


class GroupEntryRow(SubjectRow):
    """`org_group_entries` they created."""

    id: str
    group_id: str
    entry_name: str
    created_at: datetime


class GroupExtensionRow(SubjectRow):
    """`org_group_extensions`: an extension they switched on for a group."""

    group_id: str
    extension_id: str
    enabled_at: datetime


class GroupApproverNamedRow(SubjectRow):
    """`org_group_approvers`: somebody they named to decide a group's asks. Who, is the other person's and not given."""

    group_id: str
    added_at: datetime


class CreatedAppRow(SubjectRow):
    """`org_apps` they registered or own."""

    app_id: str
    owner_user_id: str | None
    created_by_user_id: str | None
    created_at: datetime


class AppExtensionRow(SubjectRow):
    """`org_app_extensions`: an extension they switched on for an app."""

    app_id: str
    extension_id: str
    enabled_at: datetime


class VmProfileRow(SubjectRow):
    """`vm_profiles` they created or last changed."""

    id: str
    name: str
    created_at: datetime
    updated_at: datetime


class VmProfileRequestRow(SubjectRow):
    """`vm_profile_requests` they decided."""

    subject_kind: str
    subject_id: str
    state: str
    decided_at: datetime | None
    reason: str | None


class VmCommandRow(SubjectRow):
    """`vm_commands` they asked for, or that ran in their own VM."""

    id: str
    producer_kind: str
    producer_id: str
    command: str
    requested_by_kind: str
    requested_by_id: str
    requested_as: str
    state: str
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    exit_code: int | None
    output: str | None
    error: str | None


class VmJobRow(SubjectRow):
    """`vm_jobs` they asked for or cancelled."""

    id: str
    command: str
    requested_as: str
    created_at: datetime
    cancelled_at: datetime | None


class ProducerEventRow(SubjectRow):
    """`producer_events` they produced."""

    extension_id: str
    kind: str
    event_type: str
    #: JSONB, stored as the producer sent it.
    payload: JsonValue
    thread: str | None
    text: str | None
    title: str | None
    start_run: bool
    #: JSONB, stored as the producer sent it.
    action: JsonValue
    #: JSONB list of attachment ids.
    attachment_ids: JsonValue
    state: str
    failed_reason: str | None
    not_handled_reason: str | None
    created_at: datetime
    delivered_at: datetime | None


class EventAttachmentRow(SubjectRow):
    """`service_attachments` on an event they produced."""

    event_id: str | None
    filename: str
    content_type: str
    size: int
    sha256: str
    created_at: datetime
    expires_at: datetime


class VmCredentialRow(SubjectRow):
    """`vm_credentials` for their VM, made by them, or revoked by them."""

    producer_kind: str
    producer_id: str
    created_by_kind: str
    created_by_id: str
    created_at: datetime
    last_used_at: datetime | None
    revoked_at: datetime | None
    revoked_reason: str | None
    revoked_by_id: str | None


class ApiKeyRow(SubjectRow):
    """`api_keys` they hold or revoked."""

    user_id: str
    name: str
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None
    revoked_at: datetime | None
    revoked_reason: str | None
    revoked_by_id: str | None


class ProducerVolumeRow(SubjectRow):
    """`producer_volumes`: their own VM's growth, or growth they caused."""

    producer_kind: str
    producer_id: str
    gib: int
    grown_by_kind: str
    grown_by_id: str
    grown_as: str
    grown_at: datetime


class VmKilledEventRow(SubjectRow):
    """`vm_killed_events`: their own VM lost without being saved, and what its next start kept."""

    producer_kind: str
    producer_id: str
    at: datetime
    reason: str
    oom: str | None
    next_start: str
    processes_lost: bool
    recorded_at: datetime


class VmRefusedWakeRow(SubjectRow):
    """`vm_refused_wakes`: a scheduled wake of their own VM held back by the awake-time allowance."""

    producer_kind: str
    producer_id: str
    at: datetime
    reason: str
    recorded_at: datetime


class DocChainAskSpaceRow(SubjectRow):
    """`docchain_ask_spaces`: a DocChain ask igni in one of their further spaces raised, and that space."""

    slug: str
    space_id: str
    recorded_at: datetime


class McpApprovalRow(SubjectRow):
    """`person_mcp_approvals` they gave."""

    server_name: str
    source: str
    approved_at: datetime


class DeviceRow(SubjectRow):
    """`devices`: a phone they registered to sign their decisions, or revoked."""

    id: str
    user_id: str
    platform: str
    name: str
    attestation: str
    attested: bool
    security_level: str
    app_attest_key_id: str | None
    created_at: datetime
    revoked_at: datetime | None
    revoked_by: str | None
    push_provider: str | None
    push_environment: str | None
    push_token_at: datetime | None


class DeviceKeyRow(SubjectRow):
    """`device_keys`: the signing keys of a phone they registered."""

    device_id: str
    role: str
    kid: str


class EventsOwnerRow(SubjectRow):
    """`person_event_owner`: which side they chose to receive their service events."""

    owner: str
    updated_at: datetime


class PersonSpaceRow(SubjectRow):
    """`app_spaces` of their own (§17.6): their cloud machines, the default one among them."""

    id: str
    name: str
    vm_profile_id: str | None
    is_default: bool
    created_at: datetime
    last_used_at: datetime | None


class ReceivedNotificationRow(SubjectRow):
    """`notifications` addressed to them."""

    id: str
    source: str
    kind: str
    title: str
    body: str | None
    actor_user_id: str | None
    actor_email: str | None
    #: JSONB: what the notification points at, shaped per kind.
    target: JsonValue
    created_at: datetime
    delivered_at: datetime | None
    read_at: datetime | None


class ProducerExportRow(SubjectRow):
    """`producer_exports` of their data, or ones they asked for."""

    producer_kind: str
    producer_id: str
    requested_by_user_id: str
    requested_at: datetime
    state: str
    finished_at: datetime | None


class RevocationRow(SubjectRow):
    """`revocations` of their tokens, here or everywhere."""

    subject_id: str
    reason: str
    created_at: datetime


class LegalHoldRow(SubjectRow):
    """`legal_holds` on them, or placed by them."""

    user_id: str
    reason: str
    placed_by_user_id: str
    placed_at: datetime


class AppLegalHoldRow(SubjectRow):
    """`app_legal_holds` they placed."""

    app_id: str
    reason: str
    placed_by_user_id: str
    placed_at: datetime


class ProducerFeedRow(SubjectRow):
    """`producer_feed`: what the gateway was last told about their VM, and their own spaces' (§17.7)."""

    producer_kind: str
    producer_id: str
    #: Them, for one of their own spaces; null for their own VM.
    owner_user_id: str | None = None
    active: bool
    #: Why they are listed inactive although a member: `group_local_only`.
    inactive_reason: str | None
    removed: bool
    removed_at: datetime | None
    erase_at: datetime | None
    changed_at: datetime
    seen_removed_at: datetime | None
    erased: bool
    legal_hold: bool
    erasure_done_at: datetime | None
    discarded_by_user_id: str | None
    discarded_at: datetime | None


class VmUsageRow(SubjectRow):
    """`cloud_vm_usage`: what their VM used, a minute or fifteen minutes at a time."""

    producer_kind: str
    producer_id: str
    resolution_s: int
    bucket_start: datetime
    node_id: str | None
    samples: int
    cpu_pct_sum: float
    cpu_pct_max: float
    memory_used_mib_sum: int
    memory_used_mib_max: int
    memory_limit_mib: int | None
    network_in_bytes_per_s_sum: float | None
    network_in_bytes_per_s_max: float | None
    network_out_bytes_per_s_sum: float | None
    network_out_bytes_per_s_max: float | None
    disk_read_bytes_per_s_sum: float | None
    disk_read_bytes_per_s_max: float | None
    disk_write_bytes_per_s_sum: float | None
    disk_write_bytes_per_s_max: float | None


class InferenceNodeRow(SubjectRow):
    """`inference_nodes` they registered."""

    node_id: str
    base_url: str
    created_at: datetime


class ThingsTheyCreated(BaseModel):
    """Everything one person authored, owned, registered or decided in one organisation.

    The field order is the wire order and matches the order
    `SubjectAccessDB.things_they_created` reads them in. Adding a group
    means adding a field here **and** its query there — every field is
    required, so forgetting either side fails loudly.
    """

    model_config = ConfigDict(frozen=True, extra='forbid')

    groups: list[CreatedGroupRow]
    group_entries: list[GroupEntryRow]
    group_extensions: list[GroupExtensionRow]
    group_approvers: list[GroupApproverNamedRow]
    apps: list[CreatedAppRow]
    app_extensions: list[AppExtensionRow]
    vm_profiles: list[VmProfileRow]
    vm_profile_requests: list[VmProfileRequestRow]
    vm_commands: list[VmCommandRow]
    vm_jobs: list[VmJobRow]
    events: list[ProducerEventRow]
    event_attachments: list[EventAttachmentRow]
    vm_credentials: list[VmCredentialRow]
    api_keys: list[ApiKeyRow]
    producer_volumes: list[ProducerVolumeRow]
    vm_killed_events: list[VmKilledEventRow]
    vm_refused_wakes: list[VmRefusedWakeRow]
    docchain_ask_spaces: list[DocChainAskSpaceRow]
    mcp_approvals: list[McpApprovalRow]
    devices: list[DeviceRow]
    device_keys: list[DeviceKeyRow]
    events_owner: list[EventsOwnerRow]
    spaces: list[PersonSpaceRow]
    notifications: list[ReceivedNotificationRow]
    producer_exports: list[ProducerExportRow]
    revocations: list[RevocationRow]
    legal_holds: list[LegalHoldRow]
    app_legal_holds: list[AppLegalHoldRow]
    producer_feed: list[ProducerFeedRow]
    vm_usage: list[VmUsageRow]
    inference_nodes: list[InferenceNodeRow]
