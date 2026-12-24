"""Tests a connection before it is added, and a model on one that is, writing nothing.

A connection being added signs with its own credentials through a
`CloudCredentials` cache of its own, dropped with the request: a draft's
secret is never kept in the app's shared cache. An organisation admin's
draft is held to what `add` holds it to (`OrgConnectionRules`): it may not
sign as the server or reach the server itself. A stored connection's model
is tested with the app's shared cache, as its traffic is signed.
"""

from __future__ import annotations

from collections.abc import Callable

import httpx

from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.inference_nodes import InferenceNodeDB
from app.services.ai.backend import InferenceBackend
from app.services.ai.org_connection_rules import OrgConnectionRules
from app.services.ai.pinned_nodes import PinnedNodes
from app.services.ai.provider_models.model_listers import ModelListers
from app.services.ai.provider_models.model_tester import ModelTester
from app.services.ai.provider_models.provider_http import ClientFactory
from app.services.ai.provider_models.schemas import ConnectionCheck, ModelTestResult
from app.services.ai.providers.credentials import CloudCredentials


class ConnectionTester:
    """The draft's connection test and model test, and a stored connection's model test."""

    def __init__(
        self,
        *,
        credentials: CloudCredentials,
        nodes: PinnedNodes,
        node_rows: InferenceNodeDB | None = None,
        rules: OrgConnectionRules | None = None,
        draft_credentials: Callable[[], CloudCredentials] = CloudCredentials,
        client_factory: ClientFactory = httpx.AsyncClient,
    ) -> None:
        self._credentials = credentials
        self._nodes = nodes
        self._node_rows = node_rows or InferenceNodeDB()
        self._rules = rules or OrgConnectionRules()
        self._draft_credentials = draft_credentials
        self._client_factory = client_factory

    async def check_draft(self, backend: InferenceBackend, *, by: PortalUser) -> ConnectionCheck:
        """Ask a connection being added for its models. Raises `OrgConnectionRefused` as `add` would."""
        await self._allowed(backend, by=by)
        listers = ModelListers(credentials=self._draft_credentials(), client_factory=self._client_factory)
        return await listers.ask(backend)

    async def test_draft_model(self, backend: InferenceBackend, *, model: str, by: PortalUser) -> ModelTestResult:
        """Test *model* on a connection being added. Raises `OrgConnectionRefused` as `add` would."""
        await self._allowed(backend, by=by)
        tester = ModelTester(credentials=self._draft_credentials(), client_factory=self._client_factory)
        return await tester.test(backend, model=model)

    async def test_stored_model(self, node_id: str, *, model: str, by: PortalUser) -> ModelTestResult:
        """Test *model* on a stored connection *by* may see. Raises `NodeNotAdded` for any other.

        *model* is igni's name for it: one the connection serves is sent by
        the provider's id its `model_ids` maps it to (an Azure deployment, a
        Bedrock profile); any other name is the provider's own id, a model
        about to be added.
        """
        found = await self._nodes.get(node_id, by=by)
        backend = await self._node_rows.to_backend(found.node, found.org_id)
        tester = ModelTester(credentials=self._credentials, client_factory=self._client_factory)
        return await tester.test(backend, model=backend.model_ids.get(model, model))

    async def _allowed(self, backend: InferenceBackend, *, by: PortalUser) -> None:
        """An organisation admin's draft may not sign as the server or point at it; a super admin's may."""
        if by.is_super_admin:
            return
        self._rules.refuse_server_identity(backend)
        await self._rules.refuse_internal_address(backend.base_url)
