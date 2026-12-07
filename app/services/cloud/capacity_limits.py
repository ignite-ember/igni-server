"""The running limits resolved level by level: server, organisation, app, profile (`docs/service-identity.md` §11.5).

A null value inherits the level above. An organisation's limit is the
smaller of its own and its ceiling; an app's and a profile's are at most
the organisation's. A stored value above a lowered limit is kept and
served clamped. A space counts toward its app's limit and takes its
priority; a person counts only where people are counted.
"""

from __future__ import annotations

from app.api.base_v1.schema.capacity_document import ServerCapacity
from app.api.base_v1.schema.capacity_limits import (
    AppCapacityBody,
    AppCapacityEffective,
    CapacityCapsBody,
    CappedBy,
    OrgCapacityEffective,
    OrgCapacityStored,
    ProfileCapacityBody,
)

#: The kinds every organisation counts; people only when `count_people`.
COUNTED_ALWAYS = ('app', 'space')


class CapacityLimits:
    """The resolution rules, as pure functions of the stored values."""

    @staticmethod
    def smaller(first: int | None, second: int | None) -> int | None:
        """The smaller limit; a null side is no limit, both null is none."""
        known = [limit for limit in (first, second) if limit is not None]
        return min(known) if known else None

    @staticmethod
    def server(caps: CapacityCapsBody) -> ServerCapacity:
        return ServerCapacity(
            max_running=caps.max_running,
            count_people=caps.count_people,
            priority=caps.default_priority,
            max_wait_s=caps.max_wait_s,
            aging_step_s=caps.aging_step_s,
        )

    @classmethod
    def org(cls, server: ServerCapacity, stored: OrgCapacityStored) -> OrgCapacityEffective:
        ceiling = stored.max_running if stored.max_running is not None else server.max_running
        priority = stored.priority if stored.priority is not None else server.priority
        low, high = priority, priority
        if stored.app_priority_min is not None and stored.app_priority_max is not None:
            low, high = stored.app_priority_min, stored.app_priority_max
        return OrgCapacityEffective(
            ceiling=ceiling,
            max_running=cls.smaller(stored.own_max_running, ceiling),
            count_people=stored.count_people if stored.count_people is not None else server.count_people,
            priority=priority,
            app_priority_min=low,
            app_priority_max=high,
            max_wait_s=stored.max_wait_s if stored.max_wait_s is not None else server.max_wait_s,
        )

    @staticmethod
    def org_capped_by(stored: OrgCapacityStored, org: OrgCapacityEffective) -> CappedBy | None:
        """`server` when the organisation's own limit is above its ceiling."""
        own, ceiling = stored.own_max_running, org.ceiling
        return 'server' if own is not None and ceiling is not None and own > ceiling else None

    @classmethod
    def app(cls, org: OrgCapacityEffective, stored: AppCapacityBody) -> AppCapacityEffective:
        priority = stored.priority if stored.priority is not None else org.priority
        return AppCapacityEffective(
            max_running=cls.smaller(stored.max_running, org.max_running),
            priority=min(max(priority, org.app_priority_min), org.app_priority_max),
        )

    @classmethod
    def profile(cls, org: OrgCapacityEffective, stored: ProfileCapacityBody) -> ProfileCapacityBody:
        return ProfileCapacityBody(max_running=cls.smaller(stored.max_running, org.max_running))

    @staticmethod
    def capped_by_org(own: int | None, org: OrgCapacityEffective) -> CappedBy | None:
        """`organisation` when an app's or a profile's own limit is above the organisation's."""
        return 'organisation' if own is not None and org.max_running is not None and own > org.max_running else None

    @staticmethod
    def counted_kinds(org: OrgCapacityEffective) -> tuple[str, ...]:
        """The producer kinds the organisation's limit counts."""
        return (*COUNTED_ALWAYS, 'person') if org.count_people else COUNTED_ALWAYS
