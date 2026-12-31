"""The answer when a named secret operation is refused.

`NamedSecrets` raises typed errors and decides no status code. This is the
one place they become HTTP responses.
"""

from __future__ import annotations

from types import TracebackType

from fastapi import HTTPException, status

from app.services.cloud.secret_errors import (
    SecretConflict,
    SecretNameRefused,
    SecretNameReserved,
    SecretNotFound,
    SecretScopeNotFound,
    SecretServiceRefused,
    SecretSettingsRefused,
    SecretValueRefused,
)


class SecretRefusals:
    """`with SecretRefusals(): ...` turns a secret refusal into a 404, 409 or 422. Anything else passes through."""

    def __enter__(self) -> SecretRefusals:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        if isinstance(exc, SecretConflict):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        if isinstance(
            exc,
            SecretNameRefused | SecretNameReserved | SecretValueRefused | SecretServiceRefused | SecretSettingsRefused,
        ):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
        if isinstance(exc, SecretNotFound | SecretScopeNotFound):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
