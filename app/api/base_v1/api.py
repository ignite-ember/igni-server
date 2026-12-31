from fastapi import APIRouter, Depends

from .endpoints.client import (
    auth,
    auth_exchange,
    auth_methods,
    chat,
    messages,
    native_sign_in,
    nodes,
    notifications,
    oauth,
    oidc,
)
from .endpoints.cloud import (
    app_keep_awake as cloud_app_keep_awake,
    app_vm_profile as cloud_app_vm_profile,
    approvals as cloud_approvals,
    decisions as cloud_decisions,
    mcp_approvals as cloud_mcp_approvals,
    my_cloud as cloud_my_cloud,
    my_devices as cloud_my_devices,
    my_docchain_asks as cloud_my_docchain_asks,
    my_events as cloud_my_events,
    my_secrets as cloud_my_secrets,
    my_spaces as cloud_my_spaces,
    space_secrets as cloud_space_secrets,
    spaces as cloud_spaces,
    vm_commands as cloud_vm_commands,
    vm_events as cloud_vm_events,
)
from .endpoints.identity import (
    clients as identity_clients,
    device_keys as identity_device_keys,
    directory as identity_directory,
    docchain_events as identity_docchain_events,
    extensions as identity_extensions,
    revocations as identity_revocations,
    service_events as identity_events,
    service_functions as identity_functions,
    service_notifications as identity_notifications,
    service_vm_profile as identity_vm_profile,
    token as identity_token,
)
from .endpoints.platform import (
    awake_time as platform_awake_time,
    capacity as platform_capacity,
    cloud_live as platform_cloud_live,
    functions as platform_functions,
    layer_builds as platform_layer_builds,
    licence_clock as platform_licence_clock,
    licence_seats as platform_licence_seats,
    producer_events as platform_producer_events,
    producer_exports as platform_producer_exports,
    producers as platform_producers,
    queue_timeouts as platform_queue_timeouts,
    sign_ins_wanted as platform_sign_ins_wanted,
    vm_commands as platform_vm_commands,
    vm_credentials as platform_vm_credentials,
    vm_events as platform_vm_events,
    vm_resets as platform_vm_resets,
)
from .endpoints.portal import (
    access_review,
    api_keys as portal_api_keys,
    apps as portal_apps,
    audit,
    authorize as portal_authorize,
    capacity_limits,
    clients as portal_clients,
    cloud_insights as portal_cloud_insights,
    cloud_usage as portal_cloud_usage,
    connection_tests,
    deployment as portal_deployment,
    devices as portal_devices,
    docchain_decisions as portal_docchain_decisions,
    erasure,
    extension_priority,
    group_approvals,
    group_entries,
    group_extensions,
    group_members,
    group_pack,
    groups,
    inference,
    keep_awake as portal_keep_awake,
    licence,
    model_budgets,
    organisation_extensions,
    organizations,
    people_spaces as portal_people_spaces,
    producer_exports as portal_producer_exports,
    producer_volumes,
    retention as portal_retention,
    run_limits,
    secret_levels as portal_secret_levels,
    secrets as portal_secrets,
    service_functions,
    space_limits,
    subject_access,
    super_admins,
    team,
    usage,
    user,
    vm_credentials as portal_vm_credentials,
    vm_profiles as portal_vm_profiles,
)
from app.security.node_token import require_node_token

router = APIRouter()

router.include_router(auth.router, tags=['Authentication'])
# Before the OAuth router: its ``/auth/{provider}`` catch-all would
# otherwise match ``/auth/oidc`` and reject it as an unknown provider.
# FastAPI matches in registration order, so the literal path has to win.
router.include_router(oidc.router, tags=['Authentication - OIDC'])
# igni mobile's Continue tap and token request (SRV-3), beside the OIDC
# routes they finish and before the provider catch-alls with them.
router.include_router(native_sign_in.router, tags=['Authentication - OIDC'])
router.include_router(auth_methods.router, tags=['Authentication'])
router.include_router(auth_exchange.router, tags=['Authentication'])
router.include_router(oauth.router, tags=['Authentication - OAuth'])
router.include_router(chat.router, tags=['Chat'])
router.include_router(messages.router, tags=['Chat'])
# igni as the identity provider for its own services: registration, the
# token endpoint, and the directory a service reads with its token. The
# discovery documents are at the root, in `app.main`. See
# docs/service-identity.md.
router.include_router(identity_clients.router, tags=['Identity'])
router.include_router(identity_token.router, tags=['Identity'])
router.include_router(identity_directory.router, tags=['Directory'])
# A person's phone keys, which a service checks a decision signed on a phone against (docs/devices.md).
router.include_router(identity_device_keys.router, tags=['Directory'])
router.include_router(identity_extensions.router)
router.include_router(identity_notifications.router)
router.include_router(identity_events.router)
router.include_router(identity_functions.router)
router.include_router(identity_docchain_events.router)
router.include_router(identity_vm_profile.router)
router.include_router(identity_revocations.router)
# Documents are not served here. They live in `igni__docchain`, which
# the CLI reaches directly with a token igni issues for it, and which
# reads people through the directory like any registered service.
#
# The notifications *feed* stays: a person's notifications span more
# than documents, and the rows live in this database.
router.include_router(notifications.router, tags=['Notifications'])

# Portal endpoints (authenticated via Bearer token)
portal_router = APIRouter()
portal_router.include_router(access_review.router, tags=['Portal - Access Review'])
portal_router.include_router(audit.router, tags=['Portal - Audit'])
portal_router.include_router(erasure.router, tags=['Portal - Erasure'])
portal_router.include_router(subject_access.router, tags=['Portal - Subject Access'])
portal_router.include_router(groups.router, tags=['Portal - Groups'])
portal_router.include_router(group_members.router, tags=['Portal - Groups'])
portal_router.include_router(group_entries.router, tags=['Portal - Groups'])
portal_router.include_router(group_extensions.router, tags=['Portal - Groups'])
portal_router.include_router(group_approvals.router, tags=['Portal - Groups'])
portal_router.include_router(group_pack.router, tags=['Portal - Groups'])
portal_router.include_router(portal_apps.router, tags=['Portal - Apps'])
portal_router.include_router(portal_vm_profiles.router, tags=['Portal - VM profiles'])
portal_router.include_router(portal_secrets.router, tags=['Portal - Secrets'])
portal_router.include_router(portal_secret_levels.router, tags=['Portal - Secrets'])
portal_router.include_router(portal_cloud_insights.router, tags=['Portal - Cloud use'])
portal_router.include_router(portal_cloud_usage.router, tags=['Portal - Cloud use'])
portal_router.include_router(portal_keep_awake.router, tags=['Portal - Cloud use'])
portal_router.include_router(portal_people_spaces.router, tags=['Portal - Cloud use'])
portal_router.include_router(portal_docchain_decisions.router, tags=['Portal - DocChain'])
portal_router.include_router(portal_vm_credentials.router, tags=['Portal - VM credentials'])
portal_router.include_router(portal_api_keys.router, tags=['Portal - API keys'])
# The organisation's phones, whose keys sign its people's decisions (docs/devices.md).
portal_router.include_router(portal_devices.router, tags=['Portal - Devices'])
portal_router.include_router(space_limits.router, tags=['Portal - Spaces'])
portal_router.include_router(run_limits.router, tags=['Portal - Run limits'])
portal_router.include_router(capacity_limits.router, tags=['Portal - Running limits'])
portal_router.include_router(model_budgets.router, tags=['Portal - Model budgets'])
portal_router.include_router(producer_volumes.router, tags=['Portal - VM profiles'])
portal_router.include_router(portal_retention.router, tags=['Portal - Retention'])
portal_router.include_router(portal_producer_exports.router, tags=['Portal - Retention'])
portal_router.include_router(inference.router, tags=['Portal - Inference'])
portal_router.include_router(connection_tests.router, tags=['Portal - Inference'])
portal_router.include_router(usage.router, tags=['Portal - Usage'])
portal_router.include_router(team.router, tags=['Portal - Team'])
portal_router.include_router(user.router, tags=['Portal - User'])
portal_router.include_router(organizations.router, tags=['Portal - Organizations'])
portal_router.include_router(super_admins.router, tags=['Portal - Super admins'])
portal_router.include_router(licence.router, tags=['Portal - Licence'])
portal_router.include_router(portal_deployment.router, tags=['Portal - Deployment'])
portal_router.include_router(portal_clients.router, tags=['Portal - Registered clients'])
portal_router.include_router(organisation_extensions.router, tags=['Portal - Registered clients'])
portal_router.include_router(service_functions.router, tags=['Portal - Registered clients'])
portal_router.include_router(extension_priority.router, tags=['Portal - Extension priority'])
portal_router.include_router(portal_authorize.router, tags=['Portal - Sign in to a client'])
router.include_router(portal_router, prefix='/portal')

# Node registration, called by whatever starts and stops the customer's
# GPU clusters. The node-token dependency is attached to the subtree
# rather than per route, so a new verb cannot be added unauthenticated by
# omission — and an unset token 404s the whole thing.
nodes_router = APIRouter(dependencies=[Depends(require_node_token)])
nodes_router.include_router(nodes.router, tags=['Inference Nodes'])
router.include_router(nodes_router)

# The cloud's gateway and node agent: platform clients, acting for the
# whole deployment with a `platform` token (docs/service-identity.md §11).
platform_router = APIRouter(prefix='/platform')
platform_router.include_router(platform_vm_commands.router, tags=['Platform - VMs'])
platform_router.include_router(platform_producer_events.router, tags=['Platform - Events'])
platform_router.include_router(platform_producers.router, tags=['Platform - Producers'])
platform_router.include_router(platform_producer_exports.router, tags=['Platform - Retention'])
platform_router.include_router(platform_vm_credentials.router, tags=['Platform - VM credentials'])
platform_router.include_router(platform_vm_resets.router, tags=['Platform - VM resets'])
platform_router.include_router(platform_sign_ins_wanted.router, tags=['Platform - VM credentials'])
platform_router.include_router(platform_licence_clock.router, tags=['Platform - Licence'])
platform_router.include_router(platform_licence_seats.router, tags=['Platform - Licence'])
platform_router.include_router(platform_awake_time.router, tags=['Platform - Cloud use'])
platform_router.include_router(platform_cloud_live.router, tags=['Platform - Cloud use'])
platform_router.include_router(platform_layer_builds.router, tags=['Platform - VM profiles'])
platform_router.include_router(platform_vm_events.router, tags=['Platform - Cloud use'])
platform_router.include_router(platform_capacity.router, tags=['Platform - Running limits'])
platform_router.include_router(platform_queue_timeouts.router, tags=['Platform - Running limits'])
platform_router.include_router(platform_functions.router, tags=['Platform - Functions'])
router.include_router(platform_router)

# Commands in producers' VMs, asked for by producers, org admins and the
# super admin (docs/service-identity.md §13).
router.include_router(cloud_vm_commands.router, tags=['VM commands'])
# A producer's own VM lost without being saved (§12.6).
router.include_router(cloud_vm_events.router, tags=['VM events'])
# A person's MCP approvals, read by igni in their cloud VM (§14).
router.include_router(cloud_mcp_approvals.router, tags=['MCP approvals'])
# Laya for cloud igni, relayed to the decisions service beside this server.
router.include_router(cloud_decisions.router, tags=['Decisions'])
# A person's own events, fetched by igni on their desktop (§15).
router.include_router(cloud_my_events.router, tags=['Events'])
# Whether a person has a cloud igni to use from the desktop, and who pulls
# their events (igni-core docs/design/local-cloud-switch.md §2.1, §7).
router.include_router(cloud_my_cloud.router, tags=['Cloud'])
router.include_router(cloud_my_spaces.router, tags=['Cloud'])
router.include_router(cloud_my_devices.router, tags=['Devices'])
router.include_router(cloud_my_docchain_asks.router, tags=['Cloud'])
# An app's spaces: a producer per end user of the app (§17).
router.include_router(cloud_spaces.router, tags=['Spaces'])
# Named secrets: an app's for its spaces, and the merged set a cloud VM's igni reads.
router.include_router(cloud_space_secrets.router, tags=['Secrets'])
router.include_router(cloud_my_secrets.router, tags=['Secrets'])
# How the tool calls in an app's VMs are approved: the app's policy, and each space's.
router.include_router(cloud_approvals.router, tags=['Approvals'])
# An app asking for its VM's profile, and reading what it has (§12.3).
router.include_router(cloud_app_vm_profile.router, tags=['VM profiles'])
# An app holding its workspace awake for a window (§12.3).
router.include_router(cloud_app_keep_awake.router, tags=['Keep awake'])
