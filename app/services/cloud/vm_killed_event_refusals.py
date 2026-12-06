"""The answer when a killed VM's report is refused: the one place its typed errors become HTTP."""

from __future__ import annotations

from types import TracebackType

from fastapi import HTTPException, status

from app.services.cloud.vm_killed_event_errors import OrganisationUnknown


class VmKilledEventRefusals:
    """`with VmKilledEventRefusals(): ...` turns a refusal into a 404; anything else passes through."""

    def __enter__(self) -> VmKilledEventRefusals:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        if isinstance(exc, OrganisationUnknown):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
