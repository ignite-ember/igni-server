"""Why a killed VM's report is refused. `VmKilledEventRefusals` decides what HTTP makes of each."""

from __future__ import annotations


class VmKilledEventRefused(Exception):
    """The report cannot be taken; the message is the caller's to read."""


class OrganisationUnknown(VmKilledEventRefused):
    def __init__(self) -> None:
        super().__init__('No such organisation')
