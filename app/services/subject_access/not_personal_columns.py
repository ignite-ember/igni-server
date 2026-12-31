"""The columns of personal-data tables that say nothing about any person."""

from __future__ import annotations

# The rest of the columns of those same tables: the ones that say nothing
# about any person. Written out rather than inferred, because "this column
# is not personal data" is a judgement and F113 is what happens when it is
# made implicitly by a pattern match.
#
# Grouped by *why*, since the reason is the part worth reviewing.
NOT_PERSONAL_COLUMNS: frozenset[str] = frozenset(
    {
        # A registered service or app: its identity, its public keys,
        # where it is reached and whether it is approved. Describes
        # software, not a person; the one column naming somebody — who
        # decided — is classified in `personal_columns.py`.
        'registered_clients.client_id',
        'registered_clients.kind',
        'registered_clients.name',
        'registered_clients.base_url',
        'registered_clients.redirect_uris',
        'registered_clients.jwks',
        'registered_clients.thumbprint',
        # A phone's public keys: what checks a signature it made. The
        # key's `kid` and App Attest's key id, which name them, are
        # classified in `personal_columns.py` and exported.
        'devices.app_attest_public_key',
        'device_keys.x',
        'device_keys.y',
        'registered_clients.state',
        'registered_clients.created_at',
        'registered_clients.decided_at',
        # An organisation's own approval of an extension: software and a decision; who decided is personal.
        'organisation_extension_approvals.client_id',
        'organisation_extension_approvals.state',
        'organisation_extension_approvals.decided_at',
        # The priority order of extensions, which settles their collisions.
        # Software; who set it is in `personal_columns.py`.
        'extension_priority.extension_id',
        'extension_priority.position',
        'extension_priority.break_glass',
        'extension_priority.set_at',
        # Surrogate keys and row identifiers. They identify a record, and
        # the record's subject is named by other columns.
        'users.id',
        'user_roles.id',
        'org_memberships.id',
        'org_group_members.id',
        'org_group_approvers.id',
        'org_groups.id',
        'org_group_entries.id',
        'org_group_extensions.id',
        'org_app_extensions.id',
        'org_apps.app_id',
        'vm_profiles.id',
        'vm_profile_requests.id',
        'vm_profile_requests.profile_id',
        'vm_commands.id',
        'vm_commands.job_id',
        'vm_jobs.id',
        'person_mcp_approvals.id',
        # A notification's own id, and the registered service that
        # posted it. Each names a *record* or a piece of software — the
        # people involved are named by ``user_id`` and the actor
        # columns, which are classified in `personal_columns.py`.
        'notifications.id',
        'notifications.source_client_id',
        # What happened, named by the service so it cannot be told
        # twice — it identifies an event, not a person.
        'notifications.event_key',
        'inference_nodes.id',
        'audit_events.id',
        # The audit trail's hash chain: a position and two digests, which name no one.
        'audit_events.seq',
        'audit_events.prev_hash',
        'audit_events.hash',
        'chat_usage.id',
        'inference_nodes.node_id',
        'org_group_entries.group_id',
    }
    | {
        # Which organisation a record belongs to, where the record is not
        # about a person. `org_memberships.org_id` is personal and is in
        # `PERSONAL_DATA_COLUMNS`; an inference node's is not.
        'audit_events.org_id',
        # The organisation that owns a model connection, or null for a shared
        # one: whose connection it is, never a person's.
        # Whether a shared connection serves every organisation or chosen ones.
        'org_groups.org_id',
        'person_event_owner.org_id',
    }
    | {
        # Configuration. Describes what the deployment does, not who
        # anybody is. Several of these have an author, and the authorship
        # is recorded in `PERSONAL_DATA_COLUMNS` — the setting itself is
        # not that person's data.
        'org_groups.description',
        'org_groups.default_model',
        # Brand overrides: colours and a logo the org chose for itself.
        # An admin authored it and that authorship is recorded in
        # `created_by_user_id`; the palette is not that admin's data,
        # and it says nothing about the people who see it.
        'org_groups.theme',
        'org_groups.is_default',
        # Where igni runs for the group's people: the organisation's
        # decision about a group, not anything about one of them.
        'org_groups.mode',
        'org_groups.allow_unchecked',
        'org_groups.approvals',
        'org_groups.updated_at',
        'org_group_entries.kind',
        'org_group_entries.content',
        'org_group_entries.content_type',
        'org_group_entries.enabled',
        'org_group_entries.updated_at',
        'org_group_entries.source_url',
        'org_group_entries.source_ref',
        'org_group_entries.source_subdir',
        'org_group_entries.model',
        'org_group_entries.is_main',
        'org_group_entries.specialists',
        'inference_nodes.name',
        'inference_nodes.base_url',
        'inference_nodes.models',
        'inference_nodes.discovered_models',
        'inference_nodes.detected_limits',
        'inference_nodes.max_concurrent',
        'inference_nodes.multimodal',
        'inference_nodes.max_output_tokens',
        'inference_nodes.prompt_cache_ttl',
        'inference_nodes.model_settings',
        'inference_nodes.enabled',
        'inference_nodes.updated_at',
        'inference_nodes.kind',
        'inference_nodes.region',
        'inference_nodes.project',
        'inference_nodes.model_ids',
        # How a node authenticates and the method's settings: a managed
        # identity's client id, a service account's address — the
        # deployment's machine identities, not a person's.
        'inference_nodes.auth',
        'inference_nodes.auth_settings',
        'organizations.updated_at',
    }
    | {
        # How a turn was served, not by whom: the backend that answered and
        # its kind. The person is `chat_usage.user_id`, classified elsewhere.
        'chat_usage.backend_id',
        'chat_usage.kind',
        # Whether that backend was shared or the organisation's own.
        'chat_usage.backend_scope',
        # How much of the prompt the cache read and wrote: counts, of a turn.
        'chat_usage.cache_read_tokens',
        'chat_usage.cache_write_tokens',
        # How much of the output was thinking: a count, of a turn.
        'chat_usage.reasoning_tokens',
        # What a corrected row held before t0035: a count, of a turn.
        'chat_usage.output_tokens_reported',
    }
    | {
        # Credentials belonging to a *system* — a GPU node's proxy key.
        # Not personal data
        # in any sense, and not `withheld` either: `withheld` means "this
        # person's, and we are not giving it to you", which would be the
        # wrong thing to tell them about a machine credential.
        'inference_nodes.api_key',
        # The same for a cloud model provider: a service account's key or
        # an app's client secret, the server's and not a person's.
        'inference_nodes.credential',
    }
    | {
        # The cloud's VMs: which profile a group or app has, which group an app is in, what a
        # profile gives a VM, the platform's caps and an organisation's
        # quota, and how the node agent handled a command. Configuration
        # and plumbing; who decided or asked is classified in `personal_columns.py`.
        'org_groups.vm_profile_id',
        # How many spaces a group lets each of its people keep (§12.9): the
        # organisation's limit for a group, not anything about one of them.
        'org_groups.max_spaces',
        'org_apps.vm_profile_id',
        'org_apps.group_id',
        'registered_clients.org_id',
        'vm_profiles.is_default',
        'vm_profiles.memory_mib',
        'vm_profiles.normal_memory_mib',
        'vm_profiles.vcpus',
        'vm_profiles.idle_before_pause_s',
        'vm_profiles.expected_memory_mib',
        'vm_profiles.erase_after_idle_days',
        'vm_profiles.internet',
        'vm_profiles.egress_hosts',
        'vm_profiles.docker',
        'vm_profiles.terminal',
        'vm_profiles.files',
        'vm_profiles.privileged_paths',
        'vm_profiles.pause_max_s',
        'vm_profiles.keep_awake_max_s',
        'vm_profiles.layer_rebuild_at',
        'vm_profiles.packages',
        'vm_profiles.setup_script',
        'vm_commands.timeout_s',
        'vm_commands.wake',
        'vm_commands.handed_to',
        'vm_commands.handed_out_at',
        'vm_jobs.scope_kind',
        'producer_feed.org_id',
        'producer_feed.profile_version',
        'producer_feed.packages_version',
        'producer_feed.layer_rebuild_at',
        'producer_feed.vm_profile',
        'producer_feed.seq',
        'producer_feed.owner_app_id',
        'producer_feed.incarnation',
        'chat_usage.app_id',
        'producer_feed.erase_after_days',
        'legal_holds.org_id',
        'app_legal_holds.org_id',
        'app_legal_holds.app_id',
        'producer_feed.discarded_label',
        'producer_feed.keep_awake_until',
        'revocations.seq',
        'revocations.kind',
        'revocations.org_id',
        'revocations.incarnation',
        'revocations.not_before_ms',
        'producer_exports.id',
        'producer_exports.incarnation',
        'producer_exports.handed_to',
        'producer_exports.handed_out_at',
        'producer_exports.error',
        'producer_exports.size',
        'producer_exports.expires_at',
        'platform_retention.id',
        'platform_retention.max_removed_member_retention_days',
        'platform_retention.updated_at',
        'org_retention.org_id',
        'org_retention.removed_member_retention_days',
        'org_retention.updated_at',
        'producer_feed.volume_gib',
        'producer_volumes.incarnation',
        # Fleet's id of a lost VM's event, the life and node it was on, and how its process ended.
        'vm_killed_events.event_id',
        'vm_killed_events.incarnation',
        'vm_killed_events.exit_code',
        'vm_killed_events.signal',
        'vm_killed_events.node',
        'vm_killed_events.message',
        'vm_refused_wakes.event_id',
        'vm_refused_wakes.node',
        'vm_refused_wakes.message',
        'vm_profiles.volume_gib',
        'vm_profiles.volume_max_gib',
        # A secret's row id, and which kind of scope it belongs to. The
        # person a person's secret belongs to, its name, value and who set
        # it are classified in `personal_columns.py`.
        'named_secrets.id',
        # Which kind of VM reported a job, an app's name or a space's id, and the app: never a person's.
        'secret_uses.id',
        'secret_uses.producer_kind',
        'secret_uses.producer_name',
        'secret_uses.app_id',
        'named_secrets.scope',
        'sealed_secrets.id',
        'sealed_secrets.scope',
        'sealed_secrets.services',
        'sealed_secrets.addresses',
        'sealed_secrets.kind',
        'secret_locks.scope',
        'secret_locks.scope_id',
        'secret_locks.name',
        'sealed_only_levels.scope',
        'sealed_only_levels.scope_id',
        # What an app or an extension asked for, and when: configuration,
        # asked for by a client, never a person.
        'vm_profile_requests.settings',
        'vm_profile_requests.version',
        'vm_profile_requests.requested_by_kind',
        'vm_profile_requests.requested_by_id',
        'vm_profile_requests.requested_at',
        'vm_profile_requests.decided_as',
        'platform_vm_caps.max_volume_gib',
        'platform_vm_caps.max_erase_after_idle_days',
        'platform_vm_caps.max_pause_s',
        'producer_feed_marks.org_id',
        'producer_feed_marks.producer_kind',
        'producer_feed_marks.n',
        'producer_events.id',
        'producer_events.client_id',
        'producer_events.event_key',
        'producer_events.expires_at',
        'producer_events.handed_out_at',
        'producer_events.dropped_reason',
        'service_functions.client_id',
        'service_functions.sha256',
        'service_functions.name',
        'service_functions.manifest',
        'service_functions.content',
        'service_functions.size',
        'service_functions.state',
        'service_functions.reason',
        'service_functions.uploaded_at',
        'service_functions.removed_at',
        'service_function_rules.client_id',
        'service_function_rules.stopped',
        'service_function_rules.addresses',
        'service_function_rules.updated_at',
        'function_feed_marks.client_id',
        'function_feed_marks.n',
        'function_feed.org_id',
        'function_feed.client_id',
        'function_feed.sha256',
        'function_feed.seq',
        'function_feed.active',
        'function_feed.removed',
        'function_feed.uploaded_at',
        'function_feed.changed_at',
        'service_attachments.id',
        'service_attachments.client_id',
        'vm_credentials.id',
        'vm_credentials.audience',
        'api_keys.id',
        'vm_credentials.generation',
        'vm_credentials.pending_pickup',
        'vm_credentials.picked_up_at',
        'vm_credentials.picked_up_by',
        'vm_credentials.rotated_at',
        'vm_credentials.retry_used',
        'producer_events.updated_at',
        'vm_jobs.scope_id',
        'vm_jobs.timeout_s',
        'platform_vm_caps.id',
        'platform_vm_caps.max_memory_mib',
        'platform_vm_caps.max_vcpus',
        'platform_vm_caps.max_idle_before_pause_s',
        'platform_vm_caps.updated_at',
        'org_vm_quotas.org_id',
        'org_vm_quotas.awake_vm_seconds_per_month',
        'org_vm_quotas.own_awake_vm_seconds_per_month',
        'org_vm_quotas.exhausted_month',
        'org_vm_quotas.updated_at',
        'platform_awake_allowance.id',
        'platform_awake_allowance.awake_vm_seconds_per_month',
        'platform_awake_allowance.updated_at',
        'platform_space_caps.id',
        'platform_space_caps.max_spaces_per_app',
        'platform_space_caps.max_spaces_per_org',
        'platform_space_caps.updated_at',
        'org_space_quotas.org_id',
        'org_space_quotas.max_spaces_per_app',
        'org_space_quotas.max_spaces',
        'org_space_quotas.updated_at',
        'platform_run_caps.id',
        'platform_run_caps.max_tool_calls',
        'platform_run_caps.max_turn_seconds',
        'platform_run_caps.max_turn_tokens',
        'platform_run_caps.detect_loops',
        'platform_run_caps.updated_at',
        'org_run_quotas.org_id',
        'org_run_quotas.max_tool_calls',
        'org_run_quotas.max_turn_seconds',
        'org_run_quotas.max_turn_tokens',
        'org_run_quotas.detect_loops',
        'org_run_quotas.updated_at',
        # How many workspaces may run at once, the priority and the longest wait: the server's,
        # an organisation's, an app's and a profile's, and the revision the gateway polls by.
        'platform_capacity_caps.id',
        'platform_capacity_caps.max_running',
        'platform_capacity_caps.count_people',
        'platform_capacity_caps.default_priority',
        'platform_capacity_caps.max_wait_s',
        'platform_capacity_caps.aging_step_s',
        'platform_capacity_caps.revision',
        'platform_capacity_caps.updated_at',
        'org_capacity_quotas.org_id',
        'org_capacity_quotas.max_running',
        'org_capacity_quotas.own_max_running',
        'org_capacity_quotas.count_people',
        'org_capacity_quotas.priority',
        'org_capacity_quotas.app_priority_min',
        'org_capacity_quotas.app_priority_max',
        'org_capacity_quotas.max_wait_s',
        'org_capacity_quotas.updated_at',
        'org_apps.max_running',
        'org_apps.priority',
        'org_apps.approvals',
        'org_apps.user_modes',
        'vm_profiles.max_running',
        'org_model_budgets.org_id',
        'org_model_budgets.model',
        'org_model_budgets.period',
        'org_model_budgets.max_tokens',
        'org_model_budgets.max_requests',
        'org_model_budgets.updated_at',
        'licence_seat_reports.module',
        'licence_seat_reports.people',
        'licence_seat_reports.band',
        'licence_seat_reports.over_band',
        'licence_seat_reports.grace_ends',
        'licence_seat_reports.term_start',
        'licence_seat_reports.client_id',
        'licence_seat_reports.reported_at',
        'org_awake_days.org_id',
        'org_awake_days.day',
        'org_awake_days.awake_vm_seconds',
        'org_awake_days.reported_at',
        'awake_report_intervals.client_id',
        'awake_report_intervals.interval_start',
        'awake_report_intervals.interval_end',
        'awake_report_intervals.recorded_at',
        'app_spaces.id',
        'app_spaces.app_id',
        'app_spaces.created_at',
        # A person's space: the profile it runs on and whether it is their default one. Configuration.
        'app_spaces.vm_profile_id',
        'app_spaces.is_default',
    }
)
