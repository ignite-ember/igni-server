"""The answer when a function operation is refused: the one place typed errors become HTTP responses."""

from __future__ import annotations

from types import TracebackType

from fastapi import HTTPException, status

from app.services.functions.errors import FunctionNotFound, PackageRefused, ServiceNotFound, TooManyFunctions


class FunctionRefusals:
    """`with FunctionRefusals(): ...` turns a refusal into a 404, 409 or 422. Anything else passes through."""

    def __enter__(self) -> FunctionRefusals:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        if isinstance(exc, FunctionNotFound | ServiceNotFound):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
        if isinstance(exc, TooManyFunctions):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        if isinstance(exc, PackageRefused):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
