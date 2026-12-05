"""Admission to a node: a lease now, or one in turn, or a refusal that says why."""

from __future__ import annotations

from functools import partial

from app.services.ai.backend import BackendLease
from app.services.ai.backend_pool import InferenceBackendPool
from app.services.ai.backend_provider import BackendConfigError
from app.services.ai.chat.errors import (
    AllNodesDrainedRefusal,
    BackendMisconfiguredRefusal,
    ModelUnavailableRefusal,
    QueueFullRefusal,
    QueueTimeoutRefusal,
)
from app.services.ai.chat.schemas import ChatCaller
from app.services.ai.fair_queue import FairQueue, QueueFull, QueueTimeout
from app.services.ai.schemas import AllBackendsDrainedError, ModelNotAvailableError, NoBackendForWireError


class ChatAdmission:
    """Every node full: wait in turn, fairly between organisations, then producers.

    A caller who leaves while waiting cancels the take, which leaves the
    queue; a slot granted as it gave up goes back to the pool.
    """

    def __init__(self, *, pool: InferenceBackendPool, queue: FairQueue, max_wait: float) -> None:
        self._pool = pool
        self._queue = queue
        self._max_wait = max_wait

    async def admit(self, *, caller: ChatCaller, model: str | None, images: bool = False) -> BackendLease:
        """A lease on a node serving *model* (any model when None), or a `ChatRefused`.

        With *images*, a node where the model accepts them while one does.
        """
        try:
            return await self._queue.take(
                org=caller.org_id or '',
                producer=caller.user_id,
                user_id=caller.user_id,
                model=model,
                acquire=partial(self._acquire, org_id=caller.org_id, images=images),
                release=self._pool.release,
                max_wait=self._max_wait,
            )
        except (ModelNotAvailableError, NoBackendForWireError) as exc:
            raise ModelUnavailableRefusal(str(exc)) from exc
        except BackendConfigError as exc:
            raise BackendMisconfiguredRefusal(str(exc)) from exc
        except AllBackendsDrainedError as exc:
            raise AllNodesDrainedRefusal(str(exc)) from exc
        except QueueFull as exc:
            raise QueueFullRefusal() from exc
        except QueueTimeout as exc:
            raise QueueTimeoutRefusal() from exc

    async def _acquire(self, user_id: str, model: str | None, *, org_id: str | None, images: bool) -> BackendLease:
        """A lease on a backend *org_id* may use: its own first, then a shared one."""
        return await self._pool.acquire(user_id, org_id=org_id, model=model, images=images)
