"""DocChain's watch events, taken once each: SRV-4.

DocChain calls `POST /v1/docchain/watch-events` with up to 100 events of one watch, signed with that watch's webhook
secret (`DocChainSignature`). igni server finds the organisation by the watch, checks the signature with the secret it
keeps sealed for it, and acts on each event it has not acted on before:

* `pending`: an ask waits for a decision. The approvers it names are told (`AskNotices`, SRV-5).
* `decided`: an ask was approved, rejected or withdrawn. The run that asked is woken (`DecisionWakes`, SRV-6).

DocChain sends at least once, so an event can come again, alone or in a later batch: an event is marked taken after
it is acted on, and one already taken is dropped. Two calls racing with the same event can both act on it before
either marks it; the wake and the notice are keyed on the event too (`event_key`), so a person is still told once.
An event that fails fails the call, and DocChain sends the batch again; those already taken are then dropped.
"""

from __future__ import annotations

import logging

from pydantic import ValidationError

from app.api.base_v1.schema.docchain_decisions import EventsTaken, MAX_BATCH_BYTES, WatchBatch
from app.db.sql.docchain_decision_watches import DocChainDecisionWatchesDB
from app.db.sql.docchain_events_taken import DocChainEventsTakenDB
from app.security.service_caller import ServiceCaller
from app.services.docchain.ask_notices import AskNotices
from app.services.docchain.decision_wakes import DecisionWakes
from app.services.docchain.signature import DocChainSignature, SignatureRefused
from app.services.secrets.off_loop import decrypt_secret_async

logger = logging.getLogger(__name__)

PENDING = 'pending'
DECIDED = 'decided'


class NotOurs(Exception):
    """The call is for no watch igni server keeps, or is not signed for it: 401, and nothing said about which."""


class Unreadable(Exception):
    """Signed, but not a batch of events: 422."""


class TooLarge(Exception):
    """413."""


class DecisionEvents:
    def __init__(
        self,
        *,
        watches: DocChainDecisionWatchesDB | None = None,
        taken: DocChainEventsTakenDB | None = None,
        notices: AskNotices | None = None,
        wakes: DecisionWakes | None = None,
    ) -> None:
        self._watches = watches or DocChainDecisionWatchesDB()
        self._taken = taken or DocChainEventsTakenDB()
        self._notices = notices or AskNotices()
        self._wakes = wakes or DecisionWakes()

    async def take(self, *, watch_id: str, signature: str | None, body: bytes) -> EventsTaken:
        if len(body) > MAX_BATCH_BYTES:
            raise TooLarge()
        watch = await self._watches.of_watch(watch_id)
        if watch is None:
            raise NotOurs(f'no organisation keeps watch {watch_id}')
        try:
            DocChainSignature.check(signature, body, await decrypt_secret_async(watch.secret_sealed))
        except SignatureRefused as refused:
            raise NotOurs(str(refused)) from refused
        try:
            batch = WatchBatch.model_validate_json(body)
        except ValidationError as unreadable:
            raise Unreadable(str(unreadable)) from unreadable
        if batch.watch_id != watch.watch_id:
            raise NotOurs('the body names another watch than the call')
        if batch.gap:
            logger.warning('DocChain dropped events of watch %s before sending them (org %s)', watch_id, watch.org_id)
        org_id = watch.org_id
        docchain = ServiceCaller(client_id=watch.client_id, name='DocChain', org_id=org_id)
        already = await self._taken.taken(org_id, watch.watch_id, [event.seq for event in batch.events])
        taken = repeats = 0
        for event in batch.events:
            if event.seq in already:
                repeats += 1
                continue
            if event.event == PENDING:
                await self._notices.waiting(docchain, event)
            elif event.event == DECIDED:
                await self._wakes.wake(docchain, event)
            if await self._taken.take(org_id, watch.watch_id, event.seq):
                taken += 1
            else:
                repeats += 1
        if taken:
            await self._taken.clear_old(org_id)
        return EventsTaken(taken=taken, repeats=repeats)
