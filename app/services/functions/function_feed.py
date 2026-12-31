"""The feed of functions Fleet prepares, runs and forgets (`docs/service-identity.md` §23).

As the producers' feed does: every change is marked by the database in the
transaction that makes it, and a read numbers what differs from what it last
listed. A function may be called while its organisation approves its service,
nobody there stopped the service's functions, and the service's extension asks
for them.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import timedelta

from app.api.base_v1.schema.functions import FunctionFeedItem, FunctionFeedPage
from app.db.sql.function_feed import FunctionFeedDB, FunctionNumbering
from app.db.sql.models.function_feed import FunctionFeedEntry
from app.db.sql.schemas.function_feed import FunctionMark, ListedFunction
from app.db.sql.schemas.tenancy import OrganisationDetached
from app.db.sql.service_extensions import ServiceExtensionDB
from app.db.sql.service_functions import ServiceFunctionsDB
from app.db.sql.tenant_registry import TenantRegistryDB
from app.services.cloud.long_poll import LongPoll
from app.services.cloud.producer_feed import FeedCursor
from app.services.cloud.service_grants import ServiceGrants
from app.services.identity.impact.grants import ServiceGrant
from app.services.identity.organisation_extension_gate import OrganisationExtensionGate

#: Kept after a deletion, longer than any call that was running then.
KEEP_REMOVED = timedelta(hours=1)
#: How long the feed goes on listing a function as removed.
KEEP_LISTED = timedelta(days=30)


class FunctionFeed:
    def __init__(self) -> None:
        self._db = FunctionFeedDB()
        self._functions = ServiceFunctionsDB()
        self._tenants = TenantRegistryDB()
        self._gate = OrganisationExtensionGate()
        self._extensions = ServiceExtensionDB()

    async def drain(self) -> int:
        """Number the functions whose state changed. Returns how many."""
        numbered = 0
        org_marks: dict[str, list[FunctionMark]] = {}
        async with self._db.numbering() as numbering:
            marks = await numbering.marks()
            active = await self._tenants.active_org_ids()
            targets: dict[str, set[str]] = defaultdict(set)
            for org_id in active:
                found = await self._marked(org_id)
                if found:
                    org_marks[org_id] = found
                    targets[org_id].update(mark.client_id for mark in found)
            changed = {mark.client_id for mark in marks}
            for org_id, client_id in await numbering.services():
                if org_id not in active or client_id in changed:
                    targets[org_id].add(client_id)
            for org_id, client_ids in targets.items():
                for client_id in sorted(client_ids):
                    numbered += await self._number(numbering, org_id, client_id, gone=org_id not in active)
            await numbering.forget(marks)
        for org_id, found in org_marks.items():
            await self._functions.forget(org_id, found)
        return numbered

    async def _marked(self, org_id: str) -> list[FunctionMark]:
        try:
            return await self._functions.marks(org_id)
        except OrganisationDetached:  # Deleted since the list was read: the next read removes its functions.
            return []

    async def _number(self, numbering: FunctionNumbering, org_id: str, client_id: str, *, gone: bool) -> int:
        kept = [] if gone else await self._functions.of(org_id, client_id)
        may_run = bool(kept) and await self._may_run(org_id, client_id)
        return await numbering.record(
            org_id,
            client_id,
            {row.sha256: ListedFunction(active=may_run, removed=False, uploaded_at=row.uploaded_at) for row in kept},
        )

    async def _may_run(self, org_id: str, client_id: str) -> bool:
        if (await self._functions.rules(org_id, client_id)).stopped:
            return False
        extension = await self._extensions.of(client_id)
        if extension is None or ServiceGrant.FUNCTIONS not in ServiceGrants.of(extension):
            return False
        return await self._gate.allows(org_id, client_id)

    async def page(self, since: str | None, *, limit: int, wait: float = 0) -> FunctionFeedPage:
        """What changed after *since*, oldest change first; with *wait*, answered as soon as something does."""
        after = FeedCursor.parse(since)

        async def fetch() -> list[FunctionFeedEntry]:
            await self.drain()
            return await self._db.after(after, limit=limit)

        rows = await LongPoll.run(fetch, wait=wait)
        return FunctionFeedPage(
            functions=[FunctionFeedItem.model_validate(row, from_attributes=True) for row in rows],
            cursor=str(rows[-1].seq if rows else after),
        )

    async def close_out(self) -> int:
        """The daily round: delete the packages, and later the rows, of functions deleted long enough ago."""
        await self.drain()
        removed = 0
        for org_id in await self._tenants.active_org_ids():
            removed += await self._functions.purge(org_id, older_than=KEEP_REMOVED)
        await self._db.purge(older_than=KEEP_LISTED)
        return removed
