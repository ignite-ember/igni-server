"""The server's and an organisation's running limits as the portal reads and saves them.

A super admin sets the server's defaults and each organisation's ceiling,
priority, apps' range and longest wait; an organisation's admins set its
own limit under the ceiling. Every save bumps the revision the gateway
polls by. Lowering a ceiling rewrites nothing below it.
"""

from __future__ import annotations

from datetime import datetime, timezone

from app.api.base_v1.schema.capacity_limits import (
    CapacityCapsBody,
    CapacityCapsResponse,
    OrgCapacityBody,
    OrgCapacityEffective,
    OrgCapacityOwnBody,
    OrgCapacityResponse,
    OrgCapacityStored,
)
from app.api.base_v1.schema.cloud_live import CloudLiveReport
from app.db.redis.cloud_live import CloudLiveStore
from app.db.sql.capacity_limits import CapacityLimitsDB
from app.db.sql.models.capacity_limits import OrgCapacityQuota, PlatformCapacityCaps
from app.db.sql.organizations import OrganizationDB
from app.db.sql.user import UserDB
from app.services.cloud.capacity_enforcement import CapacityEnforcementCheck
from app.services.cloud.capacity_limit_errors import (
    AboveServerCeiling,
    CapacityOrganisationMissing,
    RangeHalfSet,
    RangeMissesPriority,
    RangeReversed,
)
from app.services.cloud.capacity_limits import CapacityLimits
from app.services.cloud.capacity_revision import CapacityRevision
from app.services.cloud.cloud_live import STALE_AFTER_INTERVALS

#: What a gateway says of a VM paused in memory: not running, so not counted.
_PAUSED = ('paused', 'suspending')


class CapacitySettings:
    def __init__(
        self,
        *,
        db: CapacityLimitsDB | None = None,
        orgs: OrganizationDB | None = None,
        users: UserDB | None = None,
        store: CloudLiveStore | None = None,
        revision: CapacityRevision | None = None,
    ) -> None:
        self._db = db or CapacityLimitsDB()
        self._orgs = orgs or OrganizationDB()
        self._users = users or UserDB()
        self._store = store or CloudLiveStore()
        self._revision = revision or CapacityRevision(db=self._db)

    async def caps_body(self) -> CapacityCapsBody:
        return self.stored_caps(await self._db.caps())

    async def caps(self) -> CapacityCapsResponse:
        row = await self._db.caps()
        own = self.stored_caps(row)
        snapshot = await self._store.latest()
        revision = await self._db.revision()
        return CapacityCapsResponse(
            **own.model_dump(),
            own=own,
            effective=CapacityLimits.server(own),
            revision=str(revision),
            updated_by=await self._address(row.updated_by_user_id if row else None),
            updated_at=row.updated_at if row else None,
            **CapacityEnforcementCheck.of(snapshot, revision=revision).model_dump(),
        )

    async def set_caps(self, body: CapacityCapsBody, *, by_user_id: str) -> CapacityCapsResponse:
        await self._db.put_caps(body, by_user_id=by_user_id)
        await self._revision.bump()
        return await self.caps()

    async def org_stored(self, org_id: str) -> OrgCapacityStored:
        """The organisation's values as stored; 404 for no such organisation."""
        if await self._orgs.get_by_id(org_id) is None:
            raise CapacityOrganisationMissing()
        return self.stored_org(await self._db.quota(org_id))

    async def effective_org(self, org_id: str) -> OrgCapacityEffective:
        return CapacityLimits.org(CapacityLimits.server(await self.caps_body()), await self.org_stored(org_id))

    async def org(self, org_id: str) -> OrgCapacityResponse:
        stored = await self.org_stored(org_id)
        row = await self._db.quota(org_id)
        server = CapacityLimits.server(await self.caps_body())
        effective = CapacityLimits.org(server, stored)
        snapshot = await self._store.latest()
        fresh = snapshot if snapshot is not None and not self.stale(snapshot) else None
        return OrgCapacityResponse(
            org_id=org_id,
            own=stored,
            effective=effective,
            server=await self.caps_body(),
            capped_by=CapacityLimits.org_capped_by(stored, effective),
            running=self.running(fresh, org_id, effective) if fresh else None,
            waiting=sum(1 for waiter in fresh.waiting if waiter.org_id == org_id) if fresh else None,
            updated_by=await self._address(row.updated_by_user_id if row else None),
            updated_at=row.updated_at if row else None,
            **CapacityEnforcementCheck.of(snapshot, revision=await self._db.revision()).model_dump(),
        )

    async def set_org(self, org_id: str, body: OrgCapacityBody, *, by_user_id: str) -> OrgCapacityResponse:
        """A super admin's values: the apps' range must be whole, in order, and hold the organisation's priority."""
        await self.org_stored(org_id)
        if (body.app_priority_min is None) != (body.app_priority_max is None):
            raise RangeHalfSet()
        if body.app_priority_min is not None and body.app_priority_max is not None:
            if body.app_priority_min > body.app_priority_max:
                raise RangeReversed()
            server = CapacityLimits.server(await self.caps_body())
            priority = body.priority if body.priority is not None else server.priority
            if not body.app_priority_min <= priority <= body.app_priority_max:
                raise RangeMissesPriority(priority)
        await self._db.put_quota(org_id, body, by_user_id=by_user_id)
        await self._revision.bump()
        return await self.org(org_id)

    async def set_own(self, org_id: str, body: OrgCapacityOwnBody, *, by_user_id: str) -> OrgCapacityResponse:
        """The organisation's own limit, at most the ceiling in force when it is written."""
        ceiling = (await self.effective_org(org_id)).ceiling
        if body.own_max_running is not None and ceiling is not None and body.own_max_running > ceiling:
            raise AboveServerCeiling(ceiling)
        await self._db.put_own(org_id, body, by_user_id=by_user_id)
        await self._revision.bump()
        return await self.org(org_id)

    @staticmethod
    def stored_caps(row: PlatformCapacityCaps | None) -> CapacityCapsBody:
        if row is None:
            return CapacityCapsBody()
        return CapacityCapsBody(
            max_running=row.max_running,
            count_people=row.count_people,
            default_priority=row.default_priority,
            max_wait_s=row.max_wait_s,
            aging_step_s=row.aging_step_s,
        )

    @staticmethod
    def stored_org(row: OrgCapacityQuota | None) -> OrgCapacityStored:
        if row is None:
            return OrgCapacityStored()
        return OrgCapacityStored(
            max_running=row.max_running,
            own_max_running=row.own_max_running,
            count_people=row.count_people,
            priority=row.priority,
            app_priority_min=row.app_priority_min,
            app_priority_max=row.app_priority_max,
            max_wait_s=row.max_wait_s,
        )

    @staticmethod
    def stale(snapshot: CloudLiveReport) -> bool:
        age = (datetime.now(timezone.utc) - snapshot.taken_at).total_seconds()
        return age > STALE_AFTER_INTERVALS * snapshot.interval_s

    @staticmethod
    def running(snapshot: CloudLiveReport, org_id: str, org: OrgCapacityEffective) -> int:
        """The organisation's VMs its limit counts that run now: not paused, of a counted kind."""
        kinds = CapacityLimits.counted_kinds(org)
        return sum(1 for vm in snapshot.vms if vm.org_id == org_id and vm.kind in kinds and vm.state not in _PAUSED)

    async def _address(self, user_id: str | None) -> str | None:
        user = await self._users.get_by_user_id(user_id) if user_id else None
        return str(user.email) if user and user.email else None
