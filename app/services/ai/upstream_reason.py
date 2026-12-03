"""Why a provider refused a request, read out of its error body and made safe to pass on.

Every provider's error body names a type and says why: Anthropic's
``{"type": "error", "error": {"type", "message"}}``, OpenAI's and Azure's
``{"error": {"message", "type", "code"}}``, Google's ``{"error": {"code",
"message", "status"}}``, Bedrock's ``{"message"}``. Only those fields are
read, never the rest of the body, which can carry the prompt back; and the
message loses anything shaped like an address or a secret before it is
capped, because the caller sees it.
"""

from __future__ import annotations

import json
import re
from typing import Any

from pydantic import BaseModel, ConfigDict

#: The longest message passed on.
MAX_REASON_CHARS = 1000

_WORD = re.compile(r'^[A-Za-z0-9_.:-]{1,64}$')
_SCRUBS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r'\b[a-z][a-z0-9+.-]*://\S+', re.IGNORECASE), '[url]'),
    (re.compile(r'\b(bearer|basic)\s+\S+', re.IGNORECASE), r'\1 [redacted]'),
    (
        re.compile(
            r'\b(api[_-]?key|access[_-]?key|key|token|secret|password|signature|sig|credential)(["\']?\s*[=:]\s*)\S+',
            re.IGNORECASE,
        ),
        r'\1\2[redacted]',
    ),
    (re.compile(r'\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}'), '[redacted]'),
    (re.compile(r'\b(AKIA|ASIA)[0-9A-Z]{16}\b'), '[redacted]'),
    (re.compile(r'\beyJ[A-Za-z0-9_-]{10,}(\.[A-Za-z0-9_-]+)*'), '[redacted]'),
    (re.compile(r'[A-Za-z0-9+/_=-]{40,}'), '[redacted]'),
)


class UpstreamReason(BaseModel):
    """The provider's own error type, code and message, scrubbed and capped."""

    model_config = ConfigDict(frozen=True)

    message: str
    type: str | None = None
    code: str | None = None

    @classmethod
    def of(cls, body: bytes | str) -> UpstreamReason | None:
        """The reason in *body*; None when it is not an error body this reads."""
        try:
            sent: Any = json.loads(body)
        except (ValueError, TypeError):
            return None
        if not isinstance(sent, dict):
            return None
        error = sent.get('error')
        fields = error if isinstance(error, dict) else sent
        message = fields.get('message') if isinstance(fields.get('message'), str) else None
        if message is None and isinstance(error, str):
            message = error
        if not message or not message.strip():
            return None
        return cls(
            message=_scrubbed(message),
            type=_word(fields.get('type') or fields.get('status') or sent.get('__type')),
            code=_word(fields.get('code')),
        )


def _scrubbed(message: str) -> str:
    """*message* without addresses or secrets, on one line, at most `MAX_REASON_CHARS` long."""
    for pattern, replacement in _SCRUBS:
        message = pattern.sub(replacement, message)
    message = ' '.join(message.split())
    if len(message) > MAX_REASON_CHARS:
        message = message[: MAX_REASON_CHARS - 1].rstrip() + '…'
    return message


def _word(value: Any) -> str | None:
    """*value* as a short identifier, or None when it is not one."""
    if isinstance(value, bool) or not isinstance(value, str | int):
        return None
    text = str(value)
    return text if _WORD.match(text) else None
