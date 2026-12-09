"""Which AWS error an answer carries, read from its `x-amzn-ErrorType` header or its body's `__type`."""

from __future__ import annotations

from app.services.ai.provider_models.constants import AWS_ACCESS_DENIED, AWS_BAD_CREDENTIALS
from app.services.ai.provider_models.schemas import ProviderAnswer


class AwsError:
    """An AWS error answer's type: `AccessDeniedException` from ``AccessDeniedException:http://...`` or ``...#``."""

    def __init__(self, answer: ProviderAnswer) -> None:
        self.type = self._type_of(answer)

    @property
    def bad_credentials(self) -> bool:
        """The keys themselves are wrong: unknown, expired, or the signature does not match."""
        return self.type in AWS_BAD_CREDENTIALS

    @property
    def access_denied(self) -> bool:
        """The keys are good but the identity may not make this request."""
        return self.type == AWS_ACCESS_DENIED

    @staticmethod
    def _type_of(answer: ProviderAnswer) -> str | None:
        named = answer.headers.get('x-amzn-errortype')
        if not named:
            payload = answer.payload()
            if isinstance(payload, dict):
                found = payload.get('__type') or payload.get('code')
                named = found if isinstance(found, str) else None
        if not named:
            return None
        return named.split(':', 1)[0].rsplit('#', 1)[-1] or None
