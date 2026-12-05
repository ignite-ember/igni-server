"""A model request's billed usage, as metrics and as attributes of its span."""

from __future__ import annotations

from typing import Literal

from app.observability.meters import IgniMeters
from app.observability.schemas import ModelCallReading
from app.observability.span_tags import SpanTags
from app.services.ai.backend import BackendLease
from app.services.ai.chat.schemas import ChatCaller


class UsageTelemetry:
    """Records one ended request for the operator's collector; nothing while telemetry is off."""

    @staticmethod
    def record(
        api: Literal['chat', 'messages'],
        *,
        caller: ChatCaller,
        lease: BackendLease,
        model: str,
        stream: bool,
        duration_s: float,
        input_tokens: int,
        output_tokens: int,
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
    ) -> None:
        reading = ModelCallReading(
            api=api,
            org_id=caller.org_id,
            producer_kind=caller.producer_kind,
            producer_id=caller.producer_id,
            app_id=caller.app_id,
            model=model,
            connection_id=lease.backend_id,
            connection_kind=lease.kind.value,
            connection_scope=lease.scope.value,
            connection_name=lease.name,
            stream=stream,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cache_read_tokens=cache_read_tokens,
            cache_write_tokens=cache_write_tokens,
            duration_s=duration_s,
        )
        IgniMeters().model_call(reading)
        SpanTags.model_call(reading)
