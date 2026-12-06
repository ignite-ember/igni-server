"""What an OpenAI-compatible connection's prompt cache served is exported, as the messages route's is.

`/v1/chat/completions` stored `prompt_tokens_details.cached_tokens` in the usage
table but never handed it to the operator's collector, so the Models & cost
dashboard's cache panels read 0% for every OpenAI, Azure OpenAI, Vertex OpenAI
and vLLM connection (real-KVM OTel proof, 2026-12-06).
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.base_v1.schema.chat import CompletionUsage
from app.services.ai.chat import request_context
from app.services.ai.chat.request_context import ChatRequestContext


def _context() -> ChatRequestContext:
    request = MagicMock()
    request.model = 'gpt-4.1'
    return ChatRequestContext(
        caller=MagicMock(org_id='org-1', user_id='u-1', app_id=None),
        request=request,
        lease=MagicMock(backend_id='openai-1'),
        pool=MagicMock(),
        usage_db=MagicMock(log=AsyncMock()),
        queue=MagicMock(),
    )


@pytest.mark.parametrize(('details', 'exported'), [({'cached_tokens': 640}, 640), (None, 0)])
async def test_the_cache_read_reaches_the_telemetry(monkeypatch, details, exported):
    recorded: list[dict] = []
    monkeypatch.setattr(request_context.UsageTelemetry, 'record', lambda *a, **k: recorded.append(k))
    usage = CompletionUsage(prompt_tokens=1000, completion_tokens=20, total_tokens=1020, prompt_tokens_details=details)

    await _context().log_usage(usage, duration=0.4, stream=True)

    assert [(r['input_tokens'], r.get('cache_read_tokens', 0)) for r in recorded] == [(1000, exported)]
