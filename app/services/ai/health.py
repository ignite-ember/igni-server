"""Is this node actually answering?

Heartbeats only tell us about nodes that send them. A node from the
static config has never checked in, and a node an admin pinned from the
portal has nothing to check in on its behalf — so before this, two of the
three sources appeared on the page with no liveness information at all,
and a machine that had been switched off looked identical to one serving
traffic.

So we ask the node directly. Every backend gets the same treatment
regardless of where it came from, and the answer is one of three things
an operator can act on:

* **healthy** — it answered.
* **degraded** — it answered, but something is off: at capacity, or a
  registered node whose heartbeats have stopped even though the endpoint
  still responds.
* **unreachable** — it did not answer. The address is wrong, the machine
  is off, or the network is in the way.

"We have not looked yet" is deliberately *not* a fourth colour on the
page. It is reported as ``unknown`` and rendered as degraded, because an
operator asking "is my cluster up?" is not helped by grey.

## Why probing is on-demand and cached

There is no scheduler in this deployment, and adding one to poll GPUs
would be a lot of machinery for a page that is only open when somebody is
looking at it. Instead the portal's request triggers the probe, and the
result is cached in Redis for a few seconds so that several admins with
the page open — it refreshes every ten seconds — share one probe per node
rather than each generating their own.

## What a probe is

An own node is asked ``GET {base_url}/models`` (`ModelsEndpoint`); a cloud
connection its provider's listing, or its credentials (`CloudHealthProbe`).
What else is known of a node is folded in by `health_combine.combine`.
"""

from __future__ import annotations

import asyncio
import logging

import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.keys import key as redis_key
from app.services.ai import metrics as node_metrics
from app.services.ai.backend import InferenceBackend
from app.services.ai.cloud_health import CloudHealthProbe
from app.services.ai.lm_studio_listing import LmStudioListing
from app.services.ai.model_listing import ModelListing
from app.services.ai.models_endpoint import ModelsEndpoint, REJECTED_CREDENTIALS
from app.services.ai.provider_models.model_listers import ModelListers
from app.services.ai.provider_models.schemas import ConnectionCheck
from app.services.ai.providers.credentials import CloudCredentials
from app.services.ai.schemas import HealthState, NodeHealth, NodeMetrics, ProbedNode

logger = logging.getLogger(__name__)

# Long enough that a loaded node answering slowly is not called dead,
# short enough that a page render does not hang on a black-holed address.
_PROBE_TIMEOUT_SECONDS = 3.0

# How long a probe result is reused. Roughly the portal's refresh
# interval, so an open page mostly reads cache and a node coming back up
# is visible within a refresh or two.
_CACHE_TTL_SECONDS = 15


class NodeHealthProbe:
    """Asks nodes whether they are answering, and remembers briefly."""

    def __init__(
        self,
        *,
        credentials: CloudCredentials,
        timeout: float = _PROBE_TIMEOUT_SECONDS,
        listers: ModelListers | None = None,
    ) -> None:
        self._timeout = timeout
        self._listers = listers or ModelListers(credentials=credentials)
        self._endpoint = ModelsEndpoint(timeout=timeout)
        self._cloud = CloudHealthProbe(credentials=credentials, listers=self._listers)
        # One client per loop, for the reason `NodeRegistry` documents:
        # Redis clients are loop-bound.
        self._redis_by_loop: dict[int, aioredis.Redis] = {}

    async def _get_redis(self) -> aioredis.Redis:
        loop_id = id(asyncio.get_running_loop())
        client = self._redis_by_loop.get(loop_id)
        if client is None:
            client = aioredis.from_url(settings.redis_url, decode_responses=True)
            self._redis_by_loop[loop_id] = client
        return client

    async def metrics_for(self, backends: list[InferenceBackend]) -> dict[str, NodeMetrics]:
        """Scrape every node's own gauges, concurrently.

        Separate from ``check_all`` because the two answer different
        questions and fail independently: a node can be perfectly
        reachable and publish no metrics, which is not a health problem.
        """
        # A cloud provider publishes no vLLM gauges.
        own = [b for b in backends if not b.kind.is_cloud]
        results = await asyncio.gather(
            *(node_metrics.fetch(base_url=b.base_url, api_key=b.api_key, timeout=self._timeout) for b in own),
            return_exceptions=True,
        )
        return {backend.id: result for backend, result in zip(own, results) if isinstance(result, NodeMetrics)}

    async def check_all(self, backends: list[InferenceBackend]) -> dict[str, NodeHealth]:
        """Probe every backend concurrently, reusing cached answers.

        Concurrent because the alternative is a page render that takes
        the sum of every node's latency, and one unreachable address
        would make the whole cluster feel broken.
        """
        results = await asyncio.gather(
            *(self.check(backend) for backend in backends),
            return_exceptions=True,
        )
        health: dict[str, NodeHealth] = {}
        for backend, result in zip(backends, results):
            if isinstance(result, BaseException):
                # A probe that fails to even run is not evidence about the
                # node, so it is reported as unknown rather than as down.
                logger.warning('Health probe for %s could not run: %s', backend.id, result)
                health[backend.id] = NodeHealth(state=HealthState.UNKNOWN, detail='The probe could not be run')
            else:
                health[backend.id] = result
        return health

    async def list_models(self, *, base_url: str, api_key: str | None = None) -> ProbedNode:
        """Ask an address what it serves, before it is a configured node.

        The same call as a health probe, kept and parsed rather than
        discarded. A vLLM process started with ``--enable-lora`` lists its
        base model and every adapter here, which is the only practical
        way to learn adapter names: they are whatever the operator passed
        to ``--lora-modules``. Each entry's limits are kept too; a listing
        that reports none is followed by LM Studio's own (`LmStudioListing`).
        """
        answer = await self._endpoint.ask(base_url=base_url, api_key=api_key)
        health = answer.health
        listing = ModelListing(answer.payload)
        detected = listing.limits
        if listing.ids and not detected:
            detected = await LmStudioListing(timeout=self._timeout).limits(base_url=base_url, api_key=api_key)
        return ProbedNode(
            health=health,
            models=listing.ids,
            detected=detected,
            needs_credentials=health.detail == REJECTED_CREDENTIALS,
        )

    async def provider_models(self, backend: InferenceBackend) -> ConnectionCheck:
        """Ask a stored connection's provider for every model it lists, with its stored credentials."""
        return await self._listers.ask(backend)

    async def check(self, backend: InferenceBackend) -> NodeHealth:
        cached = await self._cached(backend.id)
        if cached is not None:
            return cached

        health = await self._probe(backend)
        await self._remember(backend.id, health)
        return health

    # ── Internals ────────────────────────────────────────────────────

    async def _probe(self, backend: InferenceBackend) -> NodeHealth:
        if backend.kind.is_cloud:
            return await self._cloud.check(backend)
        answer = await self._endpoint.ask(base_url=backend.base_url, api_key=backend.api_key)
        health = answer.health
        if health.state is not HealthState.HEALTHY:
            return health

        # It answered, but does it serve what we route to it? A node
        # configured for a model it does not have is never selected —
        # requests for that model report "not served by this deployment"
        # while the node sits on the page looking perfectly fine.
        served = set(ModelListing(answer.payload).ids)
        missing = [name for name in backend.models if name not in served]
        if served and missing:
            return health.model_copy(
                update={
                    'state': HealthState.DEGRADED,
                    'detail': f'Does not serve {", ".join(missing)}; it offers {", ".join(sorted(served))}',
                }
            )
        return health

    async def _cached(self, node_id: str) -> NodeHealth | None:
        try:
            raw = await (await self._get_redis()).get(redis_key('health', node_id))
        except Exception as exc:  # noqa: BLE001 — a cache miss must never break the page
            logger.warning('Could not read cached health for %s: %s', node_id, exc)
            return None
        if raw is None:
            return None
        try:
            return NodeHealth.model_validate_json(raw)
        except ValueError:
            return None

    async def _remember(self, node_id: str, health: NodeHealth) -> None:
        try:
            await (await self._get_redis()).set(
                redis_key('health', node_id), health.model_dump_json(), ex=_CACHE_TTL_SECONDS
            )
        except Exception as exc:  # noqa: BLE001 — failing to cache is not failing
            logger.warning('Could not cache health for %s: %s', node_id, exc)
