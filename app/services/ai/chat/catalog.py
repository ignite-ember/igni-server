"""The model identifiers an organisation may use, as `/chat/models` lists them."""

from __future__ import annotations

from cachetools import TTLCache

from app.api.base_v1.schema.chat import ChatModelEntry
from app.services.ai.backend_provider import BackendConfigError
from app.services.ai.pool_manager import PoolManager

#: The cache key of a caller in no organisation, who gets the shared connections only.
_NO_ORG = ''


class ChatModelCatalog:
    """Each organisation's distinct model ids — its own connections' and the shared — cached for *ttl* seconds."""

    def __init__(self, *, pools: PoolManager, ttl: float = 60, max_orgs: int = 1024) -> None:
        self._pools = pools
        self._cache: TTLCache[str, list[ChatModelEntry]] = TTLCache(maxsize=max_orgs, ttl=ttl)

    async def models(self, *, org_id: str | None, first: str | None = None) -> list[ChatModelEntry]:
        """Each model *org_id* may use once, in the order the pool first names it; cached per organisation.

        A model served by several nodes is listed once; every call goes
        through this proxy, so the caller needs only the ids — whether it
        takes images, true only when every node serving it does, its
        longest reply, and how long its prompt cache should live.

        No node at all — none configured, or the last registered one
        stopped or expired, as a cluster stopped overnight does — is an
        empty list, not an error: clients discover models on start, and a
        500 there broke them whenever the GPUs were off. Not cached, so
        the first node back is listed on the next call.

        *first*, when listed, leads: a client takes the first model as its
        default, so an app's group pin is what its igni picks.
        """
        key = org_id or _NO_ORG
        if key not in self._cache:
            try:
                served = await self._pools.get_pool().served_models(org_id=org_id)
            except BackendConfigError:
                return []
            self._cache[key] = [
                ChatModelEntry(
                    id=model.id,
                    api=model.wire,
                    multimodal=model.multimodal,
                    max_output_tokens=model.max_output_tokens,
                    max_output_tokens_source=model.max_output_tokens_source,
                    context_length=model.context_length,
                    prompt_cache_ttl=model.prompt_cache_ttl,
                )
                for model in served
            ]
        listed = list(self._cache[key])
        lead = [entry for entry in listed if entry.id == first]
        return lead + [entry for entry in listed if entry.id != first]

    def clear(self) -> None:
        """Forget every cached listing."""
        self._cache.clear()
