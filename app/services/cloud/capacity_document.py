"""The running limits as the gateway enforces them: one document, every value resolved (§11.5).

The gateway polls with the revision it holds; the answer is the whole
document when the revision moved, and nothing (304) when it did not within
the wait. Organisations with a row of their own are listed; the others take
`server`. Apps and profiles are listed when they have a value of their own.
"""

from __future__ import annotations

from app.api.base_v1.schema.capacity_document import (
    AppCapacityEntry,
    CapacityDocument,
    OrgCapacityEntry,
    ProfileCapacityEntry,
    ServerCapacity,
)
from app.api.base_v1.schema.capacity_limits import AppCapacityBody, OrgCapacityStored, ProfileCapacityBody
from app.db.redis.capacity_document import CapacityDocumentCache
from app.db.sql.capacity_limits import CapacityLimitsDB
from app.db.sql.capacity_tenant import TenantCapacityDB
from app.db.sql.tenant_registry import TenantRegistryDB
from app.services.cloud.capacity_limits import CapacityLimits
from app.services.cloud.capacity_settings import CapacitySettings
from app.services.cloud.long_poll import LongPoll


class CapacityDocuments:
    def __init__(
        self,
        *,
        db: CapacityLimitsDB | None = None,
        tenant: TenantCapacityDB | None = None,
        tenants: TenantRegistryDB | None = None,
        cache: CapacityDocumentCache | None = None,
    ) -> None:
        self._db = db or CapacityLimitsDB()
        self._tenant = tenant or TenantCapacityDB()
        self._tenants = tenants or TenantRegistryDB()
        self._cache = cache or CapacityDocumentCache()

    async def poll(self, since: int | None, *, wait: float) -> CapacityDocument | None:
        """The document when the revision is not *since*, waiting up to *wait* seconds; None when unchanged."""
        if since is None or since != await self._db.revision():
            return await self.current()

        async def moved() -> list[CapacityDocument]:
            return [] if await self._db.revision() == since else [await self.current()]

        found = await LongPoll.run(moved, wait=wait)
        return found[0] if found else None

    async def current(self) -> CapacityDocument:
        """The document at the current revision, read first so a change made meanwhile is a later revision."""
        revision = await self._db.revision()
        cache_key = await self._db.cache_key(revision)
        cached = await self._cache.get(cache_key)
        if cached is not None:
            return cached
        document = await self.build(revision)
        await self._cache.put(cache_key, document)
        return document

    async def build(self, revision: int) -> CapacityDocument:
        server = CapacityLimits.server(CapacitySettings.stored_caps(await self._db.caps()))
        stored = {row.org_id: CapacitySettings.stored_org(row) for row in await self._db.quotas()}
        apps: list[AppCapacityEntry] = []
        profiles: list[ProfileCapacityEntry] = []
        for org_id in sorted(await self._tenants.active_org_ids()):
            apps += await self._apps(org_id, server, stored.get(org_id, OrgCapacityStored()))
            profiles += await self._profiles(org_id, server, stored.get(org_id, OrgCapacityStored()))
        return CapacityDocument(
            revision=str(revision),
            server=server,
            orgs=[self._org(org_id, server, values) for org_id, values in sorted(stored.items())],
            apps=apps,
            profiles=profiles,
        )

    @staticmethod
    def _org(org_id: str, server: ServerCapacity, stored: OrgCapacityStored) -> OrgCapacityEntry:
        org = CapacityLimits.org(server, stored)
        return OrgCapacityEntry(
            org_id=org_id,
            max_running=org.max_running,
            count_people=org.count_people,
            priority=org.priority,
            max_wait_s=org.max_wait_s,
        )

    async def _apps(self, org_id: str, server: ServerCapacity, stored: OrgCapacityStored) -> list[AppCapacityEntry]:
        """An app without a limit of its own is listed with none: the organisation's applies to it anyway."""
        org = CapacityLimits.org(server, stored)
        found: list[AppCapacityEntry] = []
        for app in await self._tenant.app_limits(org_id):
            effective = CapacityLimits.app(org, AppCapacityBody(max_running=app.max_running, priority=app.priority))
            found.append(
                AppCapacityEntry(
                    org_id=org_id,
                    app_id=app.app_id,
                    max_running=effective.max_running if app.max_running is not None else None,
                    priority=effective.priority,
                )
            )
        return found

    async def _profiles(
        self, org_id: str, server: ServerCapacity, stored: OrgCapacityStored
    ) -> list[ProfileCapacityEntry]:
        org = CapacityLimits.org(server, stored)
        found: list[ProfileCapacityEntry] = []
        for profile in await self._tenant.profile_limits(org_id):
            effective = CapacityLimits.profile(org, ProfileCapacityBody(max_running=profile.max_running))
            if effective.max_running is not None:
                found.append(
                    ProfileCapacityEntry(
                        org_id=org_id, profile_id=profile.profile_id, max_running=effective.max_running
                    )
                )
        return found
