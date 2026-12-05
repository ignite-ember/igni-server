"""One admitted Messages request: the caller, the request, and the lease on the backend serving it."""

from __future__ import annotations

import logging

from redis.exceptions import RedisError

from app.api.base_v1.schema.messages import MessagesRequest
from app.db.sql.chat_usage import ChatUsageDB
from app.services.ai.backend import BackendLease
from app.services.ai.backend_provider import BackendConfigError
from app.services.ai.chat.admission import ChatAdmission
from app.services.ai.chat.errors import NodeRateLimited, NoOtherNode
from app.services.ai.chat.schemas import ChatCaller
from app.services.ai.fair_queue import FairQueue
from app.services.ai.messages.calls import CallerHeaders
from app.services.ai.messages.usage import MessagesUsage
from app.services.ai.model_budgets import ModelBudgets
from app.services.ai.pool_manager import PoolManager
from app.services.ai.providers.kinds import Wire
from app.services.ai.schemas import (
    AllBackendsDrainedError,
    ModelNotAvailableError,
    NoBackendAvailableError,
    NoBackendForWireError,
)
from app.services.ai.upstream import UpstreamFailure
from app.services.ai.usage_telemetry import UsageTelemetry

logger = logging.getLogger(__name__)

#: What the pool raises when there is no other backend to take: each is "stop looking", not a bug.
_NOTHING_TO_TAKE = (
    NoBackendAvailableError,
    AllBackendsDrainedError,
    ModelNotAvailableError,
    NoBackendForWireError,
    BackendConfigError,
    RedisError,
)


class MessagesAdmission(ChatAdmission):
    """The chat queue's admission, for a backend that speaks Anthropic's API."""

    async def _acquire(self, user_id: str, model: str | None, *, org_id: str | None, images: bool) -> BackendLease:
        """A lease on an Anthropic-wire backend *org_id* may use: its own first, then a shared one."""
        return await self._pool.acquire(user_id, org_id=org_id, model=model, wire=Wire.ANTHROPIC, images=images)


class MessagesContext:
    """One admitted request: its caller, the request, and the lease serving it — released once, however it ends."""

    def __init__(
        self,
        *,
        caller: ChatCaller,
        request: MessagesRequest,
        asked: CallerHeaders,
        lease: BackendLease,
        pools: PoolManager,
        usage_db: ChatUsageDB,
        queue: FairQueue,
        budgets: ModelBudgets | None = None,
    ) -> None:
        self._budgets = budgets
        self.caller = caller
        self.request = request
        self.asked = asked
        self.lease = lease
        self._pools = pools
        self._usage_db = usage_db
        self._queue = queue

    @property
    def model(self) -> str:
        """The model asked for, which is the model billed."""
        return self.request.model

    async def fail_over(self, *, failed_backend_id: str, failure: UpstreamFailure | None = None) -> None:
        """Hand the failed backend's slot back and take another's. `NoOtherNode` when there is none.

        Handed back the backend that just answered 429, it is `NodeRateLimited`.
        """
        pool = self._pools.get_pool()
        await self.release()
        try:
            self.lease = await pool.acquire(
                self.caller.user_id,
                org_id=self.caller.org_id,
                model=self.model,
                exclude_backend_id=failed_backend_id,
                wire=Wire.ANTHROPIC,
                images=self.request.carries_images,
            )
        except _NOTHING_TO_TAKE as exc:
            raise NoOtherNode(str(exc)) from exc
        if self.lease.backend_id == failed_backend_id and failure is not None and failure.answer_status == 429:
            raise NodeRateLimited(f'{failed_backend_id} is the only backend and is rate limited')

    async def log_usage(self, usage: MessagesUsage, *, duration: float, stream: bool) -> None:
        """Persist usage. A failure here never touches the response."""
        try:
            await self._usage_db.log(
                user_id=self.caller.user_id,
                org_id=self.caller.org_id,
                app_id=self.caller.app_id,
                model=self.model,
                input_tokens=usage.input_tokens,
                output_tokens=usage.output,
                total_tokens=usage.total_tokens,
                duration=round(duration, 3),
                stream=stream,
                backend_id=self.lease.backend_id,
                kind=self.lease.kind.value,
                backend_scope=self.lease.scope.value,
                # An estimate knows nothing of the cache: it is not a cache that read nothing.
                cache_read_tokens=usage.cache_read if usage.reported else None,
                cache_write_tokens=usage.cache_write if usage.reported else None,
            )
        except Exception as exc:  # noqa: BLE001 — usage is not the response
            logger.warning('Failed to log Messages usage: %s', exc)
        UsageTelemetry.record(
            'messages',
            caller=self.caller,
            lease=self.lease,
            model=self.model,
            stream=stream,
            duration_s=duration,
            input_tokens=usage.input_tokens,
            output_tokens=usage.output,
            cache_read_tokens=usage.cache_read,
            cache_write_tokens=usage.cache_write,
        )
        if self._budgets is not None:
            await self._budgets.record(self.caller.org_id, self.model, tokens=usage.input_tokens + usage.output)

    async def release(self) -> None:
        """Hand the backend's slot back. Never masks the request's outcome."""
        try:
            await self._pools.get_pool().release(self.lease)
        except Exception as exc:  # noqa: BLE001 — never mask the response
            logger.warning('Failed to release inference backend: %s', exc)
        self._queue.kick()
