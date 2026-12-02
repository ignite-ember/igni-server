"""Why a super admin's choice of organisations is refused."""

from __future__ import annotations


class UnknownOrganisations(LookupError):
    """Some of the chosen organisations do not exist."""

    def __init__(self, org_ids: list[str]) -> None:
        super().__init__(f'No such organisation: {", ".join(org_ids)}')


class AvailabilityNotChoosable(ValueError):
    """This kind of thing is available to every organisation and cannot be narrowed; the message says why."""
