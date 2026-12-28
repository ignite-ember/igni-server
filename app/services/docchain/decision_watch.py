"""An organisation's watch of decisions in its DocChain, as its admin sets it.

The admin makes the watch in DocChain as the app igni's agents write their asks as (`docs/docchain-decisions.md`):
`fires: decisions` on the `agent_action` type, notifying `field:started_by`, with its webhook at the URL this answers
with. DocChain shows the webhook's secret once; the admin gives it here with the watch's id, and igni server keeps it
sealed. The events are DocChain's extension's: the organisation must have approved DocChain's service.
"""

from __future__ import annotations

from app.api.base_v1.schema.docchain_decisions import DecisionWatchSet, DecisionWatchView
from app.config import settings
from app.db.sql.docchain_decision_watches import DocChainDecisionWatchesDB
from app.db.sql.service_extensions import ServiceExtensionDB
from app.services.identity.organisation_extension_gate import OrganisationExtensionGate
from app.services.secrets.off_loop import encrypt_secret_async

#: DocChain's extension id, which its service ships.
DOCCHAIN_EXTENSION = 'igni.docchain'
WEBHOOK_PATH = '/v1/docchain/watch-events'


class NoDocChain(Exception):
    """The organisation has not approved a DocChain service, so its events would have nowhere to go."""


class WatchTaken(Exception):
    """Another organisation already keeps this watch id."""


class DecisionWatch:
    def __init__(self, *, watches: DocChainDecisionWatchesDB | None = None) -> None:
        self._watches = watches or DocChainDecisionWatchesDB()

    @staticmethod
    def webhook_url() -> str:
        return settings.public_base_url.rstrip('/') + WEBHOOK_PATH

    async def view(self, org_id: str) -> DecisionWatchView:
        kept = await self._watches.of_org(org_id)
        return DecisionWatchView(
            webhook_url=self.webhook_url(),
            watch_id=kept.watch_id if kept else None,
            set_at=kept.created_at if kept else None,
        )

    async def set(self, org_id: str, body: DecisionWatchSet) -> DecisionWatchView:
        client_id = await ServiceExtensionDB().approved_owner_of(DOCCHAIN_EXTENSION)
        if client_id is None or not await OrganisationExtensionGate().allows(org_id, client_id):
            raise NoDocChain()
        other = await self._watches.of_watch(body.watch_id)
        if other is not None and other.org_id != org_id:
            raise WatchTaken()
        await self._watches.keep(
            org_id=org_id,
            watch_id=body.watch_id,
            client_id=client_id,
            secret_sealed=await encrypt_secret_async(body.secret),
        )
        return await self.view(org_id)

    async def forget(self, org_id: str) -> None:
        await self._watches.forget(org_id)
