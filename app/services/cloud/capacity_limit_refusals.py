"""The answer when a running limit is refused: 422 with the sentence, 404 for what does not exist."""

from __future__ import annotations

from types import TracebackType

from fastapi import HTTPException, status

from app.services.cloud.capacity_limit_errors import CapacityLimitRefused, CapacityTargetMissing


class CapacityLimitRefusals:
    """`with CapacityLimitRefusals(): ...`; anything else passes through untouched."""

    def __enter__(self) -> CapacityLimitRefusals:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        if isinstance(exc, CapacityLimitRefused):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
        if isinstance(exc, CapacityTargetMissing):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
