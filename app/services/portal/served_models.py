"""Which models the chat pool answers to, for refusing a name nothing serves."""

from __future__ import annotations

import logging

from app.services.ai.pool_manager import PoolManager
from app.services.ai.providers.kinds import Wire
from app.services.portal.group_errors import ModelNotForChatCompletions, ModelNotServed

logger = logging.getLogger(__name__)


class ServedModels:
    """Checks a model name against what the inference pool serves."""

    def __init__(self, *, pools: PoolManager | None = None) -> None:
        self._pools = pools or PoolManager()

    async def refuse_unserved(self, model: str | None, *, org_id: str) -> None:
        """Refuse a model no node *org_id* may use answers to: its own connections and the shared ones.

        Caught when the group or agent is saved rather than at request
        time, because the failure is otherwise invisible until somebody
        in that group tries to use it — and it lands on them, not on the
        admin who made the typo. Adapter names are free text passed to
        ``--lora-modules``, so a typo is the likely mistake rather than
        an exotic one.

        Group administration must not require the GPUs to be up: when the
        pool cannot be read, whatever the reason, the check is skipped
        with a warning.
        """
        if not model:
            return

        try:
            pairs = await self._pools.get_pool().list_available_models(org_id=org_id)
        except Exception as exc:  # noqa: BLE001 — a broken pool must not block group edits
            logger.warning('Could not check model %r against the pool: %s', model, exc)
            return

        served = {name for name, _ in pairs}
        if model not in served:
            raise ModelNotServed(model, served)

    async def refuse_unroutable_pin(self, model: str | None, *, org_id: str) -> None:
        """Refuse a group model that nothing serves, or that only `/v1/messages` serves.

        A group's pin applies to a `/v1/chat/completions` request that
        names no model; an Anthropic Messages request always names one.
        Skipped like :meth:`refuse_unserved` when the pool cannot be read.
        """
        await self.refuse_unserved(model, org_id=org_id)
        if not model:
            return
        try:
            chat_models = await self._pools.get_pool().models_on(Wire.OPENAI, org_id=org_id)
        except Exception as exc:  # noqa: BLE001 — a broken pool must not block group edits
            logger.warning('Could not check model %r against the chat-completions pool: %s', model, exc)
            return
        if model not in chat_models:
            raise ModelNotForChatCompletions(model, chat_models)
