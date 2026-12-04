"""What the portal tests of cloud backends share: the bodies they add, and the router's view of them."""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient

from app.db.sql.inference_nodes import InferenceNodeDB
from app.db.sql.models.inference_node import InferenceNode
from app.db.sql.tenant_registry import TenantRegistryDB
from app.services.ai.backend import InferenceBackend
from app.services.ai.pool_manager import PoolManager

VERTEX = {
    'node_id': 'vertex-eu',
    'kind': 'vertex_openai',
    'project': 'acme-ai',
    'region': 'europe-west4',
    'models': ['gemini-pro'],
    'model_ids': {'gemini-pro': 'google/gemini-2.5-pro'},
    'max_concurrent': 200,
}

#: Claude on Bedrock, signed with the server's own role.
BEDROCK = {
    'node_id': 'bedrock-eu',
    'kind': 'bedrock',
    'region': 'eu-central-1',
    'models': ['claude-opus-5-5'],
    'auth': 'ambient',
}

#: Claude on Vertex AI, addressed by its project and region.
VERTEX_CLAUDE = {
    'node_id': 'vertex-claude',
    'kind': 'vertex_anthropic',
    'project': 'acme-ai',
    'region': 'us-east5',
    'models': ['claude-opus-5-5'],
}

#: Anthropic's own API, with its key.
ANTHROPIC = {
    'node_id': 'anthropic',
    'kind': 'anthropic',
    'models': ['claude-opus-5-5'],
    'api_key': 'sk-ant',
}

AZURE = {
    'node_id': 'azure-eu',
    'kind': 'azure_openai',
    'base_url': 'https://acme.openai.azure.com/openai/v1',
    'models': ['gpt-5'],
}


async def routed(org_id: str | None = None) -> dict[str, InferenceBackend]:
    """Every backend as the router loads it for *org_id* (None: every organisation's), by name.

    The id is the server's to choose. An organisation's connections live in its own database.
    """
    provider = PoolManager().provider
    orgs = [org_id] if org_id is not None else await TenantRegistryDB().active_org_ids()
    backends = list(await provider.load())
    for org in orgs:
        backends += await provider.org_connections(org)
    return {backend.display_name: backend for backend in backends}


async def added(client: AsyncClient, body: dict[str, Any], headers: dict[str, str]) -> str:
    """Add a connection from the portal and return the id the server gave it."""
    resp = await client.post('/portal/inference/nodes', json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return str(resp.json()['node_id'])


async def stored_node(node_id: str) -> InferenceNode | None:
    """The row under *node_id*, in whichever organisation's database holds it."""
    for org_id in await TenantRegistryDB().active_org_ids():
        found = await InferenceNodeDB().get_by_node_id(org_id, node_id)
        if found is not None:
            return found
    return None


async def all_routed() -> list[InferenceBackend]:
    """Every backend the router loads, for every organisation."""
    return list((await routed()).values())
