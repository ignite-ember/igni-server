"""Why a running limit cannot be saved; `CapacityLimitRefusals` decides what HTTP makes of each."""

from __future__ import annotations


class CapacityLimitRefused(Exception):
    """The value cannot be saved; the message is the sentence the portal shows."""


class AboveServerCeiling(CapacityLimitRefused):
    def __init__(self, ceiling: int) -> None:
        super().__init__(f"At most {ceiling}, the limit your server's administrator set.")


class AboveOrganisationLimit(CapacityLimitRefused):
    def __init__(self, limit: int) -> None:
        super().__init__(f"At most {limit}, the organisation's limit.")


class RangeMissesPriority(CapacityLimitRefused):
    def __init__(self, priority: int) -> None:
        super().__init__(f"Apps' range must include the organisation's priority, {priority}.")


class RangeReversed(CapacityLimitRefused):
    def __init__(self) -> None:
        super().__init__("The lowest priority apps may choose must not be above the highest.")


class RangeHalfSet(CapacityLimitRefused):
    def __init__(self) -> None:
        super().__init__("Set both ends of the apps' range, or neither.")


class PriorityOutsideRange(CapacityLimitRefused):
    def __init__(self, low: int, high: int) -> None:
        super().__init__(f'Between {low} and {high} in this organisation.')


class CapacityTargetMissing(Exception):
    """The organisation, app or profile does not exist; the message says which."""


class CapacityOrganisationMissing(CapacityTargetMissing):
    def __init__(self) -> None:
        super().__init__('Organisation not found')


class CapacityAppMissing(CapacityTargetMissing):
    def __init__(self) -> None:
        super().__init__('App not found')


class CapacityProfileMissing(CapacityTargetMissing):
    def __init__(self) -> None:
        super().__init__('VM profile not found')
