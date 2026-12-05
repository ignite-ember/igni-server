"""What the chat-usage aggregates return.

Both were plain dicts with known key sets, built in `ChatUsageDB` and
splatted into response models one layer up (`UsageDataPoint(**row)`).
A column renamed on either side failed at runtime with a `TypeError`
rather than anywhere a type checker would see it.

The field names match `app/api/base_v1/schema/portal/usage.py`
deliberately — these are the same numbers, and the service's job is to
pick which of them the response carries, not to rename them on the way
through.
"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class DailyUsage(BaseModel):
    """One day's totals.

    `date` is a string because that is what the response carries and
    what the query already formatted it to; keeping a `date` object
    here would mean converting it twice.
    """

    date: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    #: The part of `output_tokens` that was thinking; None when no row that day reported it.
    reasoning_tokens: int | None = None
    request_count: int


class UsageTotals(BaseModel):
    """The whole window, summed.

    Every field is a count with a `coalesce(..., 0)` behind it, so an
    org with no usage reports zeros rather than nulls — which is why
    none of these is optional — but `reasoning_tokens` and the cache
    counts, which are None when no row in the window reported them: not
    reported is not zero.
    """

    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    reasoning_tokens: int | None = None
    request_count: int = 0
    #: Input its prompt cache served; None when no request's provider reported its cache.
    cache_read_tokens: int | None = None
    #: Input its prompt cache stored; None when no request's provider reported a write.
    cache_write_tokens: int | None = None
    #: The input of the requests whose provider reported its cache: what `cache_read_tokens` is a share of.
    cache_reported_input_tokens: int | None = None


class PersonUsage(BaseModel):
    """One person's use, as the team list shows it.

    `requests`, `total_tokens` and the cache counts cover the window the
    list is about; `last_active` is the newest request ever, so somebody
    quiet for a month reads as "a month ago" rather than "never".
    """

    user_id: str
    requests: int = 0
    total_tokens: int = 0
    last_active: datetime | None = None
    #: Input its prompt cache served; None when no request's provider reported its cache.
    cache_read_tokens: int | None = None
    #: Input its prompt cache stored; None when no request's provider reported a write.
    cache_write_tokens: int | None = None
    #: The input of the requests whose provider reported its cache: what `cache_read_tokens` is a share of.
    cache_reported_input_tokens: int | None = None


class ModelUsage(BaseModel):
    """One model's totals over a window."""

    model: str
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    request_count: int = 0
    #: Input its prompt cache served; None when no request's provider reported its cache.
    cache_read_tokens: int | None = None
    #: Input its prompt cache stored; None when no request's provider reported a write.
    cache_write_tokens: int | None = None
    #: The input of the requests whose provider reported its cache: what `cache_read_tokens` is a share of.
    cache_reported_input_tokens: int | None = None
