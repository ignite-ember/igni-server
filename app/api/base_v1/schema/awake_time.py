"""Time VMs spend awake: the Fleet gateway's reports and an organisation's month against its quota."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class OrgAwakeSeconds(BaseModel):
    """One organisation's awake VM-seconds in the interval."""

    org_id: str = Field(min_length=1)
    awake_vm_seconds: int = Field(ge=0)


class AwakeTimeReportBody(BaseModel):
    """One interval of awake time, per organisation; the interval lies within one UTC day."""

    interval_start: datetime
    interval_end: datetime
    orgs: list[OrgAwakeSeconds] = Field(max_length=100_000)

    @field_validator('orgs')
    @classmethod
    def _orgs_once(cls, orgs: list[OrgAwakeSeconds]) -> list[OrgAwakeSeconds]:
        if len({org.org_id for org in orgs}) != len(orgs):
            raise ValueError('each organisation appears once in a report')
        return orgs


class AwakeTimeReportAck(BaseModel):
    """Whether the interval was recorded now (false: it already was)."""

    interval_start: datetime
    interval_end: datetime
    recorded: bool
    #: Organisations igni server does not know, left out.
    skipped_org_ids: list[str]


class OrgAwakeTime(BaseModel):
    """An organisation's awake time in a month against its allowance; new wakes are refused once it is used up."""

    org_id: str
    #: `YYYY-MM`, UTC.
    month: str
    used_vm_seconds: int
    #: The allowance in effect (ceiling or server default, lowered by the organisation's own); null is unlimited.
    allowance_vm_seconds: int | None
    enforced: bool = True
    #: Whether the month's allowance is used up: new wakes are refused until the next month.
    exhausted: bool = False
    #: The current UTC day's; 0 when `month` is not the current one.
    today_vm_seconds: int
    #: The last report that added to the month; null when none did.
    reported_at: datetime | None


class AwakeRefused(BaseModel):
    """The organisations whose allowance for `month` is used up: the gateway refuses their new wakes."""

    #: `YYYY-MM`, UTC; the list holds for this month only.
    month: str
    org_ids: list[str]
