"""Telling approvers an agent's ask waits for them: SRV-5's, not built yet.

igni server takes each `pending` event once (`DecisionEvents`) and hands it here. SRV-5 adds an `approval`
notification to each approver the ask's policy names, carrying only the organisation and the document's slug; until
then an ask is seen by an approver who opens DocChain, and nothing is sent.
"""

from __future__ import annotations

import logging

from app.api.base_v1.schema.docchain_decisions import WatchEvent

logger = logging.getLogger(__name__)


class AskNotices:
    async def waiting(self, org_id: str, event: WatchEvent) -> None:
        logger.info('An ask waits for a decision (org %s, document %s, version %s)', org_id, event.document_id, event.n)
