"""An app's and a profile's own running limits as the portal reads and saves them, within the organisation's.

Both live in the organisation's database beside the app and the profile,
and neither is part of a producer's profile or its version: saving one
re-provisions nothing.
"""

from __future__ import annotations

from app.api.base_v1.schema.capacity_limits import (
    AppCapacityBody,
    AppCapacityParent,
    AppCapacityResponse,
    CapacityEnforcement,
    ProfileCapacityBody,
    ProfileCapacityParent,
    ProfileCapacityResponse,
)
from app.db.sql.capacity_tenant import TenantCapacityDB
from app.db.sql.schemas.capacity import StoredAppLimit, StoredProfileLimit
from app.services.cloud.capacity_enforcement import CapacityEnforcementCheck
from app.services.cloud.capacity_limit_errors import (
    AboveOrganisationLimit,
    CapacityAppMissing,
    CapacityProfileMissing,
    PriorityOutsideRange,
)
from app.services.cloud.capacity_limits import CapacityLimits
from app.services.cloud.capacity_revision import CapacityRevision
from app.services.cloud.capacity_settings import CapacitySettings


class CapacityScopedSettings:
    def __init__(
        self,
        *,
        tenant: TenantCapacityDB | None = None,
        org_settings: CapacitySettings | None = None,
        enforcement: CapacityEnforcementCheck | None = None,
        revision: CapacityRevision | None = None,
    ) -> None:
        self._tenant = tenant or TenantCapacityDB()
        self._org_settings = org_settings or CapacitySettings()
        self._enforcement = enforcement or CapacityEnforcementCheck()
        self._revision = revision or CapacityRevision()

    async def app_stored(self, org_id: str, app_id: str) -> AppCapacityBody | None:
        """The app's own values as stored; None for no such app."""
        stored = await self._tenant.app(org_id, app_id)
        return AppCapacityBody(max_running=stored.max_running, priority=stored.priority) if stored else None

    async def profile_stored(self, org_id: str, profile_id: str) -> ProfileCapacityBody | None:
        stored = await self._tenant.profile(org_id, profile_id)
        return ProfileCapacityBody(max_running=stored.max_running) if stored else None

    async def app(self, org_id: str, app_id: str) -> AppCapacityResponse:
        stored = await self._tenant.app(org_id, app_id)
        if stored is None:
            raise CapacityAppMissing()
        org = await self._org_settings.effective_org(org_id)
        own = AppCapacityBody(max_running=stored.max_running, priority=stored.priority)
        return AppCapacityResponse(
            app_id=app_id,
            own=own,
            effective=CapacityLimits.app(org, own),
            organisation=AppCapacityParent(
                max_running=org.max_running,
                priority=org.priority,
                app_priority_min=org.app_priority_min,
                app_priority_max=org.app_priority_max,
            ),
            capped_by=CapacityLimits.capped_by_org(own.max_running, org),
            **(await self._applied()).model_dump(),
        )

    async def set_app(self, org_id: str, app_id: str, body: AppCapacityBody) -> AppCapacityResponse:
        """At most the organisation's limit, and a priority within its apps' range."""
        org = await self._org_settings.effective_org(org_id)
        if body.max_running is not None and org.max_running is not None and body.max_running > org.max_running:
            raise AboveOrganisationLimit(org.max_running)
        if body.priority is not None and not org.app_priority_min <= body.priority <= org.app_priority_max:
            raise PriorityOutsideRange(org.app_priority_min, org.app_priority_max)
        limit = StoredAppLimit(app_id=app_id, max_running=body.max_running, priority=body.priority)
        if not await self._tenant.set_app(org_id, limit):
            raise CapacityAppMissing()
        await self._revision.bump()
        return await self.app(org_id, app_id)

    async def profile(self, org_id: str, profile_id: str) -> ProfileCapacityResponse:
        stored = await self._tenant.profile(org_id, profile_id)
        if stored is None:
            raise CapacityProfileMissing()
        org = await self._org_settings.effective_org(org_id)
        own = ProfileCapacityBody(max_running=stored.max_running)
        return ProfileCapacityResponse(
            profile_id=profile_id,
            own=own,
            effective=CapacityLimits.profile(org, own),
            organisation=ProfileCapacityParent(max_running=org.max_running, count_people=org.count_people),
            capped_by=CapacityLimits.capped_by_org(own.max_running, org),
            **(await self._applied()).model_dump(),
        )

    async def set_profile(self, org_id: str, profile_id: str, body: ProfileCapacityBody) -> ProfileCapacityResponse:
        """At most the organisation's limit."""
        org = await self._org_settings.effective_org(org_id)
        if body.max_running is not None and org.max_running is not None and body.max_running > org.max_running:
            raise AboveOrganisationLimit(org.max_running)
        if not await self._tenant.set_profile(org_id, StoredProfileLimit(profile_id=profile_id, **body.model_dump())):
            raise CapacityProfileMissing()
        await self._revision.bump()
        return await self.profile(org_id, profile_id)

    async def _applied(self) -> CapacityEnforcement:
        return await self._enforcement.status()
