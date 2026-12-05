"""Why a chat request was refused, in terms the router turns into HTTP.

Services raise these and never `HTTPException`; `ChatRefusals`
(`app/services/ai/chat/refusals.py`) translates `ChatRefused` in one place.
"""

from __future__ import annotations

import math

from fastapi import status

from app.services.ai.upstream import UpstreamFailure

#: Seconds a caller refused for capacity is told to wait.
RETRY_AFTER_SECONDS = 30


class ChatRefused(Exception):
    """A request this server will not serve, with the status and sentence to answer with."""

    def __init__(
        self,
        *,
        status_code: int,
        detail: str,
        retry_after: int | None = None,
        error_type: str | None = None,
        error_code: str | None = None,
    ) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
        self.retry_after = retry_after
        #: The provider's own error type and code, when the refusal is the provider's.
        self.error_type = error_type
        self.error_code = error_code


class QueueFullRefusal(ChatRefused):
    """Every node is full and so is the queue."""

    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail='Every inference node is at capacity and the queue is full. Please retry shortly.',
            retry_after=RETRY_AFTER_SECONDS,
        )


class QueueTimeoutRefusal(ChatRefused):
    """Waited the longest a request may for a node."""

    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail='Waited the longest a request may for a free inference node. Please retry.',
            retry_after=RETRY_AFTER_SECONDS,
        )


class BudgetSpentRefusal(ChatRefused):
    """The organisation used its allowance of this model for the day or month; said for the person."""

    def __init__(self, detail: str) -> None:
        super().__init__(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


class ModelUnavailableRefusal(ChatRefused):
    """No node serves the model asked for."""

    def __init__(self, detail: str) -> None:
        super().__init__(status_code=status.HTTP_404_NOT_FOUND, detail=detail)


class BackendMisconfiguredRefusal(ChatRefused):
    """No node configured, or a configuration that does not parse: a 503, since waiting will not help."""

    def __init__(self, detail: str) -> None:
        super().__init__(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail)


class AllNodesDrainedRefusal(ChatRefused):
    """Every node was taken out of rotation from the portal: a 503 that says who can put one back."""

    def __init__(self, detail: str) -> None:
        super().__init__(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail)


class UpstreamRefusal(ChatRefused):
    """The nodes tried did not produce a usable answer; the failure says which way."""

    def __init__(self, failure: UpstreamFailure) -> None:
        answer = failure.answer_status
        reason = failure.reason
        super().__init__(
            status_code=answer,
            detail=failure.sentence,
            retry_after=_retry_after(failure) if answer == status.HTTP_429_TOO_MANY_REQUESTS else None,
            error_type=reason.type if reason else None,
            error_code=reason.code if reason else None,
        )
        self.failure = failure


def _retry_after(failure: UpstreamFailure) -> int:
    """The provider's own wait, rounded up, or ours when it named none."""
    asked = failure.retry_after
    return max(math.ceil(asked), 1) if asked is not None else RETRY_AFTER_SECONDS


class NoOtherNode(Exception):
    """A failover could not take another node."""


class NodeRateLimited(NoOtherNode):
    """The only node left is the one that just answered 429: asking it again at once cannot help."""
