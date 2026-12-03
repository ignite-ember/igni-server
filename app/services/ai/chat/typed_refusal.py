"""An HTTP refusal that carries the provider's own error type and code to the route that shapes it."""

from __future__ import annotations

from fastapi import HTTPException


class TypedRefusal(HTTPException):
    """A refusal naming the provider's error type and code, for the error body; None takes the status's own."""

    def __init__(
        self,
        *,
        status_code: int,
        detail: str,
        headers: dict[str, str] | None = None,
        error_type: str | None = None,
        error_code: str | None = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=detail, headers=headers)
        self.error_type = error_type
        self.error_code = error_code
