"""The band: how many people the licence covers, and what happens past it.

The band binds **at the point of commitment, never at the point of work**.
What stops is not the work already running; it is the next new thing the
customer would commit to. Over the band everything keeps working for a
grace month — 30 days unless the licence says otherwise — and after that
new commitments are refused. Running work continues and nothing is
deleted.

Format 1's band does not bind: it is reported, and the overage is settled
at renewal. `BandVerdict.allows_new_commitment` knows that, so a module
asks one thing and gets the right answer whichever format it reads.

The count is an argument, not something this module keeps: a module owns
its ledger and says how many actives it has and when it first crossed the
band. The verdict hands the effective crossing back, so the caller can
keep it: the deadline is set **once**, on the first crossing, and does not
restart when the count grows.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from enum import StrEnum

from pydantic import BaseModel, ConfigDict

from .dates import Dates
from .format import DEFAULT_GRACE_DAYS, LicencePayload, Module


class BandState(StrEnum):
    """Where a module stands against its band."""

    #: Inside the band.
    WITHIN = 'within'
    #: Over the band, inside the grace month: everything still works.
    OVER = 'over'
    #: Over the band, grace month spent: new commitments are refused.
    OVER_GRACE = 'over_grace'
    #: No band at all: the unlimited tier, or the factory.
    UNBANDED = 'unbanded'


class ModuleBand(BaseModel):
    """The band one module's licence carries, and whether it binds."""

    model_config = ConfigDict(frozen=True)

    module: Module
    #: How many people the licence covers. None: no cap.
    people: int | None = None
    #: How many apps may exist at a time (Fleet); spaces never count. None: no cap.
    app_vms: int | None = None
    #: The grace month, in days.
    grace_days: int = DEFAULT_GRACE_DAYS
    #: Whether the band binds. Format 1's band is reported, never enforced.
    enforced: bool = False


class BandVerdict(BaseModel):
    """Where the deployment stands against one module's band."""

    model_config = ConfigDict(frozen=True)

    state: BandState
    #: The band: how many people the licence covers. None: no cap.
    people: int | None = None
    #: How many people are counted.
    count: int
    #: Whether the band binds. False for format 1, where it is reported only.
    enforced: bool = False
    #: When the module first crossed the band. Set once, on the first crossing.
    over_since: datetime | None = None
    #: When the grace month ends. None while the module is within the band.
    grace_ends: datetime | None = None
    #: Whole days until the grace ends, rounded up.
    days_left: int | None = None
    #: The sentence to show people. None when there is nothing to say.
    message: str | None = None

    def allows_new_commitment(self) -> bool:
        """Whether one more new commitment may be taken on.

        Running work is never stopped by this: what stops is the next new
        thing. A format-1 band does not bind, so it never refuses.
        """
        return not self.enforced or self.state is not BandState.OVER_GRACE


def module_band(payload: LicencePayload, module: Module) -> ModuleBand:
    """The band one module's licence carries."""
    grace_days = payload.grace_days(module)
    return ModuleBand(
        module=module,
        people=payload.band(module),
        app_vms=payload.app_cap(module),
        grace_days=DEFAULT_GRACE_DAYS if grace_days is None else grace_days,
        enforced=payload.band_enforced(),
    )


def band_verdict(
    band: ModuleBand,
    *,
    count: int,
    over_since: datetime | None = None,
    now: datetime,
) -> BandVerdict:
    """Where the module stands against its band, on a count of actives.

    `over_since` is when the module first crossed the band, kept by the
    caller: the grace month is set once, on that day, and does not restart
    when the count grows. When the caller has not crossed yet, the verdict
    says when it did — `now` — so the caller can keep that.
    """
    if band.people is None:
        return BandVerdict(state=BandState.UNBANDED, people=None, count=count, enforced=band.enforced)
    if count <= band.people:
        return BandVerdict(
            state=BandState.WITHIN,
            people=band.people,
            count=count,
            enforced=band.enforced,
            over_since=over_since,
        )
    since = over_since if over_since is not None else now
    if not band.enforced:
        # Format 1: the band is reported and the overage is settled at renewal.
        # There is no grace month, because nothing is refused.
        return BandVerdict(
            state=BandState.OVER,
            people=band.people,
            count=count,
            enforced=False,
            over_since=over_since,
            message=f'This licence covers {band.people} people; the deployment has {count}. '
            'Nothing is blocked: the band is adjusted at renewal.',
        )
    grace_ends = since + timedelta(days=band.grace_days)
    days = Dates.days_until(grace_ends, now=now)
    if now < grace_ends:
        return BandVerdict(
            state=BandState.OVER,
            people=band.people,
            count=count,
            enforced=True,
            over_since=since,
            grace_ends=grace_ends,
            days_left=days,
            message=f'This licence covers {band.people} people; the deployment has {count}. '
            f'Everything keeps working until {Dates.long(grace_ends)} ({Dates.in_days(days)}), '
            'and new commitments are refused after that.',
        )
    return BandVerdict(
        state=BandState.OVER_GRACE,
        people=band.people,
        count=count,
        enforced=True,
        over_since=since,
        grace_ends=grace_ends,
        days_left=days,
        message=f'This licence covers {band.people} people; the deployment has {count}. '
        f'The grace month ended on {Dates.long(grace_ends)}: new commitments are refused, '
        'and the work already running continues.',
    )
