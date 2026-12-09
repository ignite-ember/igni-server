"""What the portal shows about the customer's GPUs, and how it manages them.

A self-hosted deployment's inference capacity is the customer's own
hardware and their own bill, which makes "how busy is it, and do we need
another one" a question they ask us rather than a provider. This is the
page that answers it, and — for nodes added here — the place they are
managed from.

## Everything is shown, and everything has a colour

Nodes arrive from three places and used to carry wildly different amounts
of liveness information: registered ones had a heartbeat, static ones had
nothing at all. So a machine that had been switched off looked exactly
like one serving traffic.

Now every node is probed, whatever its source, and reports healthy,
degraded or unreachable. Nothing is hidden for failing — a node an admin
added that cannot be reached stays on the page and turns red, because
"it disappeared" is a worse answer than "it is down".

## Admin-only, and scoped to the organisation

Base URLs and node names describe the shape of a private network, and
the write endpoints add machines that developers' prompts get sent to.
An ordinary member has no reason to enumerate the first and must not be
able to do the second.

A connection is shared — a super admin's, serving every organisation —
or one organisation's own. An organisation admin sees the shared ones and
its own, and adds, changes, drains and removes only its own; another
organisation's, and a shared one its organisation is not chosen for,
answer exactly as a connection that does not exist. A super admin sees
and manages every one.
"""

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response, status

from app.api.base_v1.schema.audit_detail import ModelSettingsAudit
from app.api.base_v1.schema.nodes import (
    AvailableModels,
    InferenceOverviewView,
    InferenceStatusView,
    NodeDrainRequest,
    NodeDrainView,
    NodeProbeRequest,
    NodeProbeResult,
    NodeStatusView,
    OrganisationConnectionsView,
)
from app.api.base_v1.schema.pinned_nodes import BackendKindView, PinnedNodeCreate, PinnedNodeUpdate, PinnedNodeView
from app.api.base_v1.schema.portal.user import PortalAccount, PortalUser
from app.config import settings
from app.db.sql.organizations import OrganizationDB
from app.db.sql.tenant_registry import TenantRegistryDB
from app.middlewares.request_audit import RequestAudit
from app.security.portal_auth import get_current_portal_user, require_admin
from app.security.super_admin import require_super_admin
from app.services.ai.chat.services import ChatServices
from app.services.ai.connection_viewer import ConnectionViewer
from app.services.ai.fleet_schemas import (
    ConnectionNameTaken,
    ModelsNotListed,
    NodeDefinitionInvalid,
    NodeNotAdded,
    NodeNotServing,
    OrgConnectionRefused,
    OwnerOrgUnknown,
    ScopeNotAllowed,
    SharedConnectionReadOnly,
)
from app.services.ai.fleet_status import FleetStatus
from app.services.ai.health import NodeHealthProbe
from app.services.ai.node_registry import HEARTBEAT_INTERVAL_SECONDS
from app.services.ai.node_rotation import NodeRotation
from app.services.ai.org_connection_rules import OrgConnectionRules
from app.services.ai.pinned_nodes import PinnedNodes
from app.services.ai.providers.credentials import CloudCredentials
from app.services.ai.schemas import HealthState

router = APIRouter()


def require_connection_manager(current_user: PortalUser = Depends(get_current_portal_user)) -> PortalUser:
    """A super admin, or an organisation admin: may add, probe, change, drain or remove connections.

    Which connections is `PinnedNodes`' and `NodeRotation`'s to say: an
    organisation admin only its own organisation's, a super admin every one.
    """
    if not (current_user.is_super_admin or current_user.org_role == 'admin'):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='Admin access required')
    return current_user


#: A super admin manages any organisation's connections by naming it; everyone else acts in their own.
_ORG_QUERY = Query(
    default=None,
    description=(
        'A super admin only: the organisation whose connections to read or change; absent is the one acting in. '
        'Anyone else naming another organisation gets a 404.'
    ),
)


async def _acting_in(user: PortalUser, org_id: str | None) -> PortalUser:
    """*user*, acting in *org_id* when a super admin names it; a name anyone else gives must be their own."""
    if org_id is None or org_id == user.org_id:
        return user
    if not user.is_super_admin or await OrganizationDB().get_by_id(org_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f'No organisation {org_id!r} here')
    return user.model_copy(update={'org_id': org_id})


async def connection_manager_in(
    org_id: str | None = _ORG_QUERY, current_user: PortalUser = Depends(require_connection_manager)
) -> PortalUser:
    """A connection manager, in the organisation named (a super admin) or the one acting in."""
    return await _acting_in(current_user, org_id)


async def admin_in(org_id: str | None = _ORG_QUERY, current_user: PortalUser = Depends(require_admin)) -> PortalUser:
    """An admin, in the organisation named (a super admin) or the one acting in."""
    return await _acting_in(current_user, org_id)


# Providers rather than `Depends(FleetStatus)`: FastAPI would read the
# constructors' keyword arguments as query parameters.


def node_probe(request: Request) -> NodeHealthProbe:
    """The fleet's health probe, asking the app's one cloud-credentials cache."""
    return NodeHealthProbe(credentials=CloudCredentials.of_app(request.app))


def fleet_status(probe: NodeHealthProbe = Depends(node_probe)) -> FleetStatus:
    return FleetStatus(probe=probe)


def org_connection_rules() -> OrgConnectionRules:
    return OrgConnectionRules()


def pinned_nodes(request: Request) -> PinnedNodes:
    """With the app's model catalog, if built, so a change of who may use a connection is listed at once."""
    services = ChatServices.built_for(request.app)
    return PinnedNodes(catalog=services.catalog if services is not None else None)


def node_rotation() -> NodeRotation:
    return NodeRotation()


@router.get(
    '/inference',
    response_model=InferenceStatusView,
    status_code=status.HTTP_200_OK,
    description=(
        "Live statistics and health of the organisation's own connections (the one the caller acts in), then "
        "the backends the server's operator defined outside the portal."
    ),
)
async def get_inference_status(
    current_user: PortalUser = Depends(admin_in),
    fleet: FleetStatus = Depends(fleet_status),
) -> InferenceStatusView:
    return InferenceStatusView.of(
        await fleet.snapshot(viewer=ConnectionViewer.of(current_user)),
        registration_enabled=bool(settings.node_registration_token),
        heartbeat_interval_seconds=HEARTBEAT_INTERVAL_SECONDS,
    )


@router.get(
    '/inference/overview',
    response_model=InferenceOverviewView,
    status_code=status.HTTP_200_OK,
    description=(
        "A super admin's read-only view: each organisation's own connections, and the backends the "
        "server's operator defined outside the portal. Connections are changed in their organisation."
    ),
)
async def get_inference_overview(
    current_user: PortalAccount = Depends(require_super_admin),
    fleet: FleetStatus = Depends(fleet_status),
) -> InferenceOverviewView:
    names = {str(org.id): str(org.display_name) for org, _ in await OrganizationDB().all_with_member_counts()}
    # An organisation whose database was never opened has no connections to read.
    provisioned = set(await TenantRegistryDB().active_org_ids())
    orgs = sorted(names, key=lambda org_id: (names[org_id], org_id))
    read = [org_id for org_id in orgs if org_id in provisioned]
    each, deployment = await fleet.overview(read)
    found = dict(zip(read, each, strict=True))
    return InferenceOverviewView(
        organisations=[
            OrganisationConnectionsView(
                org_id=org_id,
                name=names[org_id],
                connections=[NodeStatusView.of(s) for s in found[org_id].nodes] if org_id in found else [],
            )
            for org_id in orgs
        ],
        deployment=[NodeStatusView.of(s) for s in deployment.nodes],
    )


@router.get(
    '/inference/models',
    response_model=AvailableModels,
    status_code=status.HTTP_200_OK,
    description=(
        "Model ids the organisation's own connections and the operator's backends serve, for choosing a group default."
    ),
)
async def list_models(
    current_user: PortalUser = Depends(require_admin),
    fleet: FleetStatus = Depends(fleet_status),
) -> AvailableModels:
    """What the portal can offer as a group's model.

    A portal-authenticated twin of ``/chat/models``. The portal must not
    call the client endpoint: that one authenticates a real user JWT, the
    portal session is a different scheme, and the 401 it returns is
    indistinguishable to the browser from an expired session — so asking
    for it logs the admin out.
    """
    org_id = current_user.org_id or None
    return AvailableModels(
        models=await fleet.model_ids(org_id=org_id), chat_completions=await fleet.chat_model_ids(org_id=org_id)
    )


@router.post(
    '/inference/nodes/discover',
    response_model=NodeProbeResult,
    status_code=status.HTTP_200_OK,
    deprecated=True,
    description=(
        'Ask a node which models it serves, before adding it. Deprecated: POST /inference/nodes/draft/test asks any '
        'kind, with its credentials, and says what became of them.'
    ),
)
async def discover_node(
    body: NodeProbeRequest = Body(...),
    current_user: PortalUser = Depends(require_connection_manager),
    probe: NodeHealthProbe = Depends(node_probe),
    rules: OrgConnectionRules = Depends(org_connection_rules),
) -> NodeProbeResult:
    """Read the node's own model list.

    So an admin pastes an address and picks from what is actually there,
    rather than typing ids that have to match exactly. A mistyped id does
    not error — the node simply never gets selected for that model — and
    LoRA adapter names are whatever the operator passed to
    ``--lora-modules``, which nobody remembers.

    An organisation admin may not have the server probe itself or its
    cloud metadata service (`OrgConnectionRules`).
    """
    if not current_user.is_super_admin:
        try:
            await rules.refuse_internal_address(body.base_url)
        except OrgConnectionRefused as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    served = await probe.list_models(base_url=body.base_url, api_key=body.api_key)
    return NodeProbeResult(
        reachable=served.health.state is not HealthState.UNREACHABLE,
        models=served.models,
        detected=served.detected,
        detail=served.health.detail,
        latency_ms=served.health.latency_ms,
        needs_credentials=served.needs_credentials,
    )


@router.post(
    '/inference/nodes/{node_id}/discover',
    response_model=NodeProbeResult,
    status_code=status.HTTP_200_OK,
    description=(
        "Ask the connection's provider which models it offers now, with its stored address and credentials, and "
        "keep the list as the connection's discovered_models, and the limits it reports as its detected_limits, "
        "when it answers with a list: an own server's /models, Anthropic's /v1/models, Bedrock's inference "
        'profiles and foundation models. A connection on Vertex AI or Azure is 422: its provider does not list, '
        'so each model is added by its id and tested. Who may call it is as for PATCH.'
    ),
)
async def rediscover_node(
    node_id: str,
    current_user: PortalUser = Depends(connection_manager_in),
    probe: NodeHealthProbe = Depends(node_probe),
    nodes: PinnedNodes = Depends(pinned_nodes),
) -> NodeProbeResult:
    try:
        served = await nodes.rediscover(node_id, by=current_user, probe=probe)
    except NodeNotAdded as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ModelsNotListed as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    return NodeProbeResult(
        reachable=served.health.state is not HealthState.UNREACHABLE,
        models=served.models,
        detected=served.detected,
        detail=served.health.detail,
        latency_ms=served.health.latency_ms,
        needs_credentials=served.needs_credentials,
    )


@router.get(
    '/inference/auth-methods',
    response_model=list[BackendKindView],
    description='Each kind of backend and the ways it can authenticate, the first being its default.',
)
async def auth_methods(current_user: PortalUser = Depends(require_admin)) -> list[BackendKindView]:
    """The server's own table, so the portal's form can never offer a method the server refuses."""
    return BackendKindView.every()


@router.post(
    '/inference/nodes',
    response_model=PinnedNodeView,
    status_code=status.HTTP_201_CREATED,
    description=(
        'Add a model connection to an organisation: a GPU node or a cloud model service. Every connection '
        'belongs to one organisation (org_id, or the one acting in) and only its traffic routes there; nothing '
        "is shared. It is routed to immediately and never expires. An organisation admin's may not sign as the "
        'server or point at it. node_id is the name chosen: the connection gets an id of its own, that name '
        "plus a random suffix, returned as node_id. 409 for a name the organisation's connections already use."
    ),
)
async def add_node(
    request: Request,
    body: PinnedNodeCreate = Body(...),
    current_user: PortalUser = Depends(require_connection_manager),
    nodes: PinnedNodes = Depends(pinned_nodes),
) -> PinnedNodeView:
    try:
        saved = await nodes.add(body, by=current_user)
    except ConnectionNameTaken as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except (NodeDefinitionInvalid, OrgConnectionRefused) as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except ScopeNotAllowed as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except OwnerOrgUnknown as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    if body.model_settings:
        RequestAudit.of(request).add_detail(ModelSettingsAudit(model_settings=body.model_settings))
    return PinnedNodeView.of(saved.node, org_id=saved.org_id)


@router.get(
    '/inference/nodes/{node_id}',
    response_model=PinnedNodeView,
    description=(
        'One connection added here, for the edit form. 404 for a node this deployment did not add, and for '
        "another organisation's connection."
    ),
)
async def get_node(
    node_id: str,
    current_user: PortalUser = Depends(admin_in),
    nodes: PinnedNodes = Depends(pinned_nodes),
) -> PinnedNodeView:
    """The stored definition, not the live status.

    `GET /inference` answers what the fleet is *doing* — load, health,
    heartbeats — and is the wrong source for a form: it reports a
    node's live state rather than its stored definition, and carries no
    `enabled` at all. An edit form needs the row as written, which is
    what this returns.

    404 for a registered or statically-configured node, deliberately.
    Those are defined elsewhere — by whatever started the cluster, or by
    the config file — and offering a form that cannot save is worse than
    offering none.
    """
    try:
        saved = await nodes.get(node_id, by=current_user)
    except NodeNotAdded as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f'{exc}. A registered node is defined by whatever started it.',
        ) from exc
    return PinnedNodeView.of(saved.node, org_id=saved.org_id)


@router.patch(
    '/inference/nodes/{node_id}',
    response_model=PinnedNodeView,
    description=(
        'Change a connection added here. Omitting api_key leaves the stored one alone. An organisation admin '
        "changes its own organisation's; another organisation's is 404."
    ),
)
async def edit_node(
    request: Request,
    node_id: str,
    body: PinnedNodeUpdate = Body(...),
    current_user: PortalUser = Depends(connection_manager_in),
    nodes: PinnedNodes = Depends(pinned_nodes),
) -> PinnedNodeView:
    try:
        saved = await nodes.edit(node_id, body.changes(), by=current_user)
    except NodeNotAdded as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (NodeDefinitionInvalid, OrgConnectionRefused) as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    if body.model_settings is not None:
        RequestAudit.of(request).add_detail(ModelSettingsAudit(model_settings=body.model_settings))
    return PinnedNodeView.of(saved.node, org_id=saved.org_id)


@router.delete(
    '/inference/nodes/{node_id}',
    status_code=status.HTTP_204_NO_CONTENT,
    description=(
        'Remove a connection added here. Idempotent for a super admin. An organisation admin removes only its '
        "own organisation's: another organisation's, or one that is gone, is 404."
    ),
)
async def remove_node(
    node_id: str,
    current_user: PortalUser = Depends(connection_manager_in),
    nodes: PinnedNodes = Depends(pinned_nodes),
) -> Response:
    try:
        await nodes.remove(node_id, by=current_user)
    except NodeNotAdded as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    '/inference/nodes/{node_id}/drain',
    response_model=NodeDrainView,
    description=(
        'Stop routing new requests to this node. Works for any node, however it got here — '
        'registered, added from the portal, or named in the static config. In-flight requests '
        'finish on it. The decision has no expiry and survives the node re-registering or '
        'restarting; only Resume clears it. An organisation admin drains only its own connections.'
    ),
)
async def drain_node(
    node_id: str,
    body: NodeDrainRequest = Body(default=NodeDrainRequest()),
    current_user: PortalUser = Depends(connection_manager_in),
    rotation: NodeRotation = Depends(node_rotation),
) -> NodeDrainView:
    try:
        record = await rotation.drain(node_id, by=current_user, reason=body.reason)
    except NodeNotServing as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except SharedConnectionReadOnly as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    return NodeDrainView(**record.model_dump(exclude={'node_id'}))


@router.delete(
    '/inference/nodes/{node_id}/drain',
    status_code=status.HTTP_204_NO_CONTENT,
    description=(
        'Let this node serve again. Idempotent for a super admin; an organisation admin resumes only its own '
        'connections.'
    ),
)
async def resume_node(
    node_id: str,
    current_user: PortalUser = Depends(connection_manager_in),
    rotation: NodeRotation = Depends(node_rotation),
) -> Response:
    try:
        await rotation.resume(node_id, by=current_user)
    except NodeNotServing as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except SharedConnectionReadOnly as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)
