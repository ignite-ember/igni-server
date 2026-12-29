"""Telling approvers an agent's ask waits for them: SRV-5 (`docs/docchain-decisions.md`, "`pending`").

igni server takes each `pending` event once (`DecisionEvents`) and hands it here. Each approver the event names (the
people the ask's policy names in DocChain, a group as its members) gets one `approval` notification from DocChain's
extension, carrying only the organisation and the document's slug: not the tool, not its input, not who asked. The
approver reads the ask itself in DocChain, as they may. Its target is DocChain's page at that document, where the
extension has the page.

* **Who.** `NotificationDelivery` keeps only the organisation's active members, so an approver DocChain names who has
  left is told nothing.
* **Once.** Keyed on the document and the version waiting (`approval:<document id>:<n>`): a person is told about a
  version once however often DocChain sends it, and again for a later version that waits.
* **Now.** The people told are woken with an `approval` event on their notification stream, on every server process
  (`Nudger.approval_waiting`), so an open igni reads its asks within seconds, without push.
* **Pushed.** Where the deployment sends pushes (SRV-7), the people told now have their phones pushed through igni's
  push relay with the organisation and the slug (`ApprovalPushes`), so a locked phone shows the ask too. A push that
  does not go out is logged, and the notification stands.
* **Never a lost event.** An ask that names nobody, more than DocChain lists, or arrives while DocChain's extension is
  not uploaded is logged and taken: sending it again would change nothing. A failed write fails the event, and
  DocChain sends it again.
"""

from __future__ import annotations

import logging
from typing import Final

from app.api.base_v1.schema.docchain_decisions import WatchEvent
from app.api.base_v1.schema.notification import ServiceNotification
from app.db.sql.schemas.notification import NotificationTarget
from app.db.sql.service_extensions import ServiceExtensionDB
from app.security.service_caller import ServiceCaller
from app.services.devices.approval_pushes import ApprovalPushes
from app.services.docchain.decision_watch import DOCCHAIN_EXTENSION
from app.services.notifications.delivery import NotificationDelivery

logger = logging.getLogger(__name__)

#: The notification's kind, and its stream event.
APPROVAL: Final = 'approval'
#: What it says: that something waits, never what.
TITLE = 'An agent is waiting for your approval'
#: DocChain's page, which opens the document its `slug` param names.
DOCCHAIN_PAGE = DOCCHAIN_EXTENSION


class AskNotices:
    def __init__(
        self,
        *,
        delivery: NotificationDelivery | None = None,
        extensions: ServiceExtensionDB | None = None,
        pushes: ApprovalPushes | None = None,
    ) -> None:
        self._delivery = delivery or NotificationDelivery()
        self._extensions = extensions or ServiceExtensionDB()
        self._pushes = pushes or ApprovalPushes()

    async def waiting(self, docchain: ServiceCaller, event: WatchEvent) -> int:
        """Tell the approvers `event` names that its ask waits for them. Answers how many were told now."""
        org_id = docchain.org_id
        people = sorted({approver.user_id for approver in event.approvers if approver.user_id})
        if event.approvers_more:
            logger.warning(
                'An ask names more approvers than DocChain lists; the first %d are told (org %s, document %s)',
                len(people),
                org_id,
                event.document_id,
            )
        if not people:
            logger.info('An ask waits with no approver to tell (org %s, document %s)', org_id, event.document_id)
            return 0
        extension = await self._extensions.of(docchain.client_id)
        if extension is None:
            logger.warning(
                'An ask waits, and DocChain has no extension uploaded to tell its approvers from (org %s, document %s)',
                org_id,
                event.document_id,
            )
            return 0
        has_page = DOCCHAIN_PAGE in NotificationDelivery.pages_of(extension)
        notice = ServiceNotification(
            kind=APPROVAL,
            title=TITLE,
            target=NotificationTarget(page=DOCCHAIN_PAGE, params={'slug': event.slug}) if has_page else None,
            event_key=f'{APPROVAL}:{event.document_id}:{event.n or 0}',
            recipients=people,
        )
        told = await self._delivery.written(docchain, [notice], wake=APPROVAL)
        try:
            await self._pushes.ask_waits(org_id, event.slug, {ref.user_id for ref in told})
        except Exception as exc:  # the notice is written; a push is a courtesy on top
            # The type only: a database error's message can carry its parameters, a push token among them.
            logger.error(
                'Pushing an ask failed (%s; org %s, document %s)', type(exc).__name__, org_id, event.document_id
            )
        return len(told)
