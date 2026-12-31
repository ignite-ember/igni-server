"""Function packages: a service uploads them, an organisation's admin decides about them, Fleet prepares them.

A package belongs to one service in one organisation (`docs/service-identity.md` §23).
"""

from __future__ import annotations

import asyncio

from app.api.base_v1.schema.endpoint_address import EndpointAddress
from app.api.base_v1.schema.function_manifest import FunctionManifest
from app.api.base_v1.schema.functions import (
    FunctionStateReport,
    OrganisationFunction,
    OrganisationFunctions,
    UploadedFunction,
)
from app.db.sql.models.registered_client import SERVICE
from app.db.sql.models.service_function import ServiceFunction
from app.db.sql.registered_clients import RegisteredClientDB
from app.db.sql.revocations import FeedSignals
from app.db.sql.service_functions import ServiceFunctionsDB
from app.security.service_caller import ServiceCaller
from app.services.cloud.service_grants import ServiceExtensionOf, ServiceGrants
from app.services.functions.errors import FunctionNotFound, PackageRefused, ServiceNotFound, TooManyFunctions
from app.services.functions.function_package import FunctionPackage
from app.services.identity.impact.grants import ServiceGrant

#: The most a service keeps in one organisation: old versions are its own to delete.
MAX_FUNCTIONS = 200


class ServiceFunctions:
    """What the uploading service may do with its own packages."""

    def __init__(self, db: ServiceFunctionsDB | None = None) -> None:
        self._db = db or ServiceFunctionsDB()

    async def upload(self, caller: ServiceCaller, sha256: str, content: bytes) -> UploadedFunction:
        """Check and keep a package. The same one twice is one; one that failed or was deleted starts again."""
        ServiceGrants.require(await ServiceExtensionOf.caller(caller), {ServiceGrant.FUNCTIONS})
        # Off the event loop: unpacking and parsing a megabyte holds the processor.
        package = await asyncio.to_thread(FunctionPackage, content)
        if package.sha256 != sha256:
            raise PackageRefused(f'The path names {sha256}, and the package is {package.sha256}')
        known = await self._db.get(caller.org_id, caller.client_id, sha256)
        if known is None and await self._db.count(caller.org_id, caller.client_id) >= MAX_FUNCTIONS:
            raise TooManyFunctions(MAX_FUNCTIONS)
        kept = await self._db.put(
            caller.org_id,
            ServiceFunction(
                client_id=caller.client_id,
                sha256=sha256,
                name=package.manifest.name,
                manifest=package.manifest.model_dump(mode='json', by_alias=True),
                content=content,
                size=len(content),
            ),
        )
        await FeedSignals().notify()
        return await self._uploaded(caller, kept)

    async def state(self, caller: ServiceCaller, sha256: str) -> UploadedFunction:
        kept = await self._db.get(caller.org_id, caller.client_id, sha256)
        if kept is None:
            raise FunctionNotFound()
        return await self._uploaded(caller, kept)

    async def remove(self, caller: ServiceCaller, sha256: str) -> str:
        """No new call; its files go once running ones have ended. Answers its name."""
        return await _removed(self._db, caller.org_id, caller.client_id, sha256)

    async def _uploaded(self, caller: ServiceCaller, kept: ServiceFunction) -> UploadedFunction:
        rules = await self._db.rules(caller.org_id, caller.client_id)
        return UploadedFunction(
            sha256=kept.sha256,
            name=kept.name,
            state=kept.state,
            reason=kept.reason,
            uploaded_at=kept.uploaded_at,
            stopped=rules.stopped,
        )


class FunctionAdministration:
    """What an organisation's admin sees and decides about a service's functions."""

    def __init__(self, db: ServiceFunctionsDB | None = None, clients: RegisteredClientDB | None = None) -> None:
        self._db = db or ServiceFunctionsDB()
        self._clients = clients or RegisteredClientDB()

    async def listing(self, org_id: str, client_id: str) -> OrganisationFunctions:
        await self._service(client_id)
        rules = await self._db.rules(org_id, client_id)
        return OrganisationFunctions(
            functions=[self._described(row) for row in await self._db.of(org_id, client_id)],
            stopped=rules.stopped,
            addresses=[EndpointAddress.model_validate(address) for address in rules.addresses],
        )

    async def set_stopped(self, org_id: str, client_id: str, *, stopped: bool, by_user_id: str | None) -> None:
        await self._service(client_id)
        await self._db.set_stopped(org_id, client_id, stopped=stopped, by_user_id=by_user_id)
        await FeedSignals().notify()

    async def set_addresses(
        self, org_id: str, client_id: str, *, addresses: list[EndpointAddress], by_user_id: str | None
    ) -> None:
        await self._service(client_id)
        await self._db.set_addresses(
            org_id, client_id, addresses=[address.model_dump() for address in addresses], by_user_id=by_user_id
        )

    async def remove(self, org_id: str, client_id: str, sha256: str) -> str:
        await self._service(client_id)
        return await _removed(self._db, org_id, client_id, sha256)

    async def _service(self, client_id: str) -> None:
        client = await self._clients.get(client_id)
        if client is None or client.kind != SERVICE:
            raise ServiceNotFound()

    @staticmethod
    def _described(row: ServiceFunction) -> OrganisationFunction:
        return OrganisationFunction.described(
            FunctionManifest.model_validate(row.manifest),
            sha256=row.sha256,
            state=row.state,
            reason=row.reason,
            uploaded_at=row.uploaded_at,
            size=row.size,
        )


class FunctionPreparation:
    """What Fleet reads and reports while it prepares a package."""

    def __init__(self, db: ServiceFunctionsDB | None = None) -> None:
        self._db = db or ServiceFunctionsDB()

    async def package(self, org_id: str, client_id: str, sha256: str) -> bytes:
        content = await self._db.content(org_id, client_id, sha256)
        if content is None:
            raise FunctionNotFound()
        return content

    async def report(self, org_id: str, client_id: str, sha256: str, report: FunctionStateReport) -> None:
        if not await self._db.set_state(org_id, client_id, sha256, state=report.state, reason=report.reason):
            raise FunctionNotFound()


async def _removed(db: ServiceFunctionsDB, org_id: str, client_id: str, sha256: str) -> str:
    name = await db.remove(org_id, client_id, sha256)
    if name is None:
        raise FunctionNotFound()
    await FeedSignals().notify()
    return name
