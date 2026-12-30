"""A decision wakes the run that asked: SRV-6.

For each `decided` event, igni server delivers an `approval_decided` event item to DocChain's extension for each
person the event names: the person whose run asked (igni's watch tells `field:started_by`). It goes the way any
service item goes (`ProducerEvents`, `docs/service-identity.md` §15): stored once per person and decision, and
delivered to their cloud VM, waking it, or to their desktop, whichever holds their events. An ask one of the person's
further spaces recorded (`AskSpaces`) wakes that space instead, whose run asked. igni there then reads the ask's
decisions from DocChain itself and acts only on what it checks there: the item says only where to look.

A person who left, or who no longer has DocChain's extension on, is not woken, and the event is not sent again for
them; anything else that fails fails the call, so DocChain sends it again.
"""

from __future__ import annotations

import logging

from fastapi import HTTPException

from app.api.base_v1.schema.docchain_decisions import WatchEvent
from app.api.base_v1.schema.producer_events import DeliverItemRequest
from app.db.sql.models.app_space import SPACE
from app.security.producer import ProducerRef
from app.security.service_caller import ServiceCaller
from app.services.auth.jwt_service import PERSON
from app.services.cloud.producer_event_errors import EventRefused
from app.services.cloud.producer_events import ProducerEvents
from app.services.docchain.ask_spaces import AskSpaces

logger = logging.getLogger(__name__)

#: The item's type: igni's word, which its DocChain handling listens for.
APPROVAL_DECIDED = 'approval_decided'


class DecisionWakes:
    def __init__(self, events: ProducerEvents | None = None, spaces: AskSpaces | None = None) -> None:
        self._events = events or ProducerEvents()
        self._spaces = spaces or AskSpaces()

    async def wake(self, docchain: ServiceCaller, event: WatchEvent) -> int:
        """Items stored for the people `event` names; a repeat of one already stored counts none."""
        if event.decision is None:
            logger.warning('A decided event without its decision (document %s): not delivered', event.document_id)
            return 0
        if event.recipients_more:
            logger.warning('A decision names more people than one call carries (document %s)', event.document_id)
        stored = 0
        for recipient in event.recipients:
            space_id = await self._spaces.space_to_wake(docchain.org_id, event.slug, recipient.user_id)
            item = DeliverItemRequest(
                producer=(
                    ProducerRef(kind=SPACE, id=space_id) if space_id else ProducerRef(kind=PERSON, id=recipient.user_id)
                ),
                kind='event',
                type=APPROVAL_DECIDED,
                payload={
                    'document_id': event.document_id,
                    'slug': event.slug,
                    'n': event.n,
                    'decision': {'seq': event.decision.seq, 'kind': event.decision.kind},
                },
                event_key=f'{APPROVAL_DECIDED}:{event.document_id}:{event.decision.seq}',
            )
            try:
                accepted = await self._events.deliver(docchain, item)
            except EventRefused as refused:
                logger.info('A decision not delivered to %s: %s', recipient.user_id, type(refused).__name__)
                continue
            except HTTPException as refused:
                if refused.status_code >= 500:
                    raise
                logger.info('A decision not delivered to %s: %s', recipient.user_id, refused.detail)
                continue
            stored += 0 if accepted.duplicate else 1
        return stored
