"""Testing a connection on the add page before it exists, and a model on one that does.

The add page tests the address and the credentials (`POST
/inference/nodes/draft/test`), offers what the provider listed, and where
it cannot list, tests each model typed (`POST
/inference/nodes/draft/models/test`). A stored connection's model is
tested by `POST /inference/nodes/{node_id}/models/test`. Nothing is
written; each call is one or a few requests to the provider.

Who may call them is who may add a connection; an organisation admin's
draft is held to what adding it would be held to.
"""

from fastapi import APIRouter, Body, Depends, HTTPException, Request, status

from app.api.base_v1.endpoints.portal.inference import connection_manager_in, pinned_nodes, require_connection_manager
from app.api.base_v1.schema.connection_draft import ConnectionDraft
from app.api.base_v1.schema.connection_tests import DraftModelTest, ModelTest
from app.api.base_v1.schema.portal.user import PortalUser
from app.services.ai.backend import BackendInvalid, InferenceBackend
from app.services.ai.fleet_schemas import NodeNotAdded, OrgConnectionRefused
from app.services.ai.pinned_nodes import PinnedNodes
from app.services.ai.provider_models.connection_tester import ConnectionTester
from app.services.ai.provider_models.schemas import ConnectionCheck, ModelTestResult
from app.services.ai.providers.credentials import CloudCredentials

router = APIRouter()


def connection_tester(request: Request, nodes: PinnedNodes = Depends(pinned_nodes)) -> ConnectionTester:
    """Over the app's one credentials cache, for stored connections; a draft gets a cache of its own."""
    return ConnectionTester(credentials=CloudCredentials.of_app(request.app), nodes=nodes)


def _drafted(draft: ConnectionDraft, *, model: str | None = None) -> InferenceBackend:
    """The draft as the router would see it, or the 422 naming what is wrong with it."""
    try:
        return draft.draft_backend(model=model)
    except BackendInvalid as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.post(
    '/inference/nodes/draft/test',
    response_model=ConnectionCheck,
    status_code=status.HTTP_200_OK,
    description=(
        "Test a connection before adding it: its provider is called with the draft's address and credentials, "
        'and its models are listed where the provider lists them (an own server or OpenAI-compatible API, '
        "Anthropic's API, Bedrock). Vertex AI and Azure answer listing not_listable: add each model by its id "
        'and test it. Nothing is stored. A provider that cannot be reached or refuses is a 200 saying so. 422 for '
        "a draft the router could not use, and for an organisation admin's that signs as the server or points at it."
    ),
)
async def test_draft(
    body: ConnectionDraft = Body(...),
    current_user: PortalUser = Depends(require_connection_manager),
    tester: ConnectionTester = Depends(connection_tester),
) -> ConnectionCheck:
    try:
        return await tester.check_draft(_drafted(body), by=current_user)
    except OrgConnectionRefused as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.post(
    '/inference/nodes/draft/models/test',
    response_model=ModelTestResult,
    status_code=status.HTTP_200_OK,
    description=(
        "Test one model on a connection before adding it: one request for one output token, sent by the "
        "provider's own id (model) the way real traffic will be. A refusal is a 200 with its outcome and the "
        "provider's message. Nothing is stored. 422 as for POST /inference/nodes/draft/test."
    ),
)
async def test_draft_model(
    body: DraftModelTest = Body(...),
    current_user: PortalUser = Depends(require_connection_manager),
    tester: ConnectionTester = Depends(connection_tester),
) -> ModelTestResult:
    try:
        return await tester.test_draft_model(_drafted(body, model=body.model), model=body.model, by=current_user)
    except OrgConnectionRefused as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.post(
    '/inference/nodes/{node_id}/models/test',
    response_model=ModelTestResult,
    status_code=status.HTTP_200_OK,
    description=(
        "Test one model on a stored connection with its stored address and credentials: one request for one "
        "output token. model is igni's name for it: one the connection serves is sent by the provider's id its "
        "model_ids maps it to, any other name as the provider's own id; the result's model is the id sent. "
        "Nothing is stored. Who may call it is as for PATCH; another organisation's connection is 404."
    ),
)
async def test_stored_model(
    node_id: str,
    body: ModelTest = Body(...),
    current_user: PortalUser = Depends(connection_manager_in),
    tester: ConnectionTester = Depends(connection_tester),
) -> ModelTestResult:
    try:
        return await tester.test_stored_model(node_id, model=body.model, by=current_user)
    except NodeNotAdded as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
