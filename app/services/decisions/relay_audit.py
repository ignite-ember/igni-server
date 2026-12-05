"""One audit row per relayed decision: who asked, which checkpoint, how long; never the texts."""

from __future__ import annotations

import time
from typing import Literal

from fastapi import Request

from app.api.base_v1.schema.audit_detail import DecisionRelayedAudit
from app.config import settings
from app.middlewares.request_audit import RequestAudit
from app.security.producer import ProducerCaller
from app.services.decisions.call_facts import DecisionCallFacts
from app.services.decisions.relayed_answer import RelayedAnswer


class DecisionsRelayAudit:
    """Adds a relayed decision's facts to its request's audit row, which the middleware writes."""

    @staticmethod
    def note(
        request: Request,
        caller: ProducerCaller,
        route: Literal['predict', 'decide'],
        body: bytes,
        answer: RelayedAnswer,
        started: float,
    ) -> None:
        """Record this decision (the route is not one the audit policy names) unless `DECISIONS_AUDIT` is off."""
        if not settings.decisions_audit:
            return
        facts = DecisionCallFacts.read(route, body, answer)
        audit = RequestAudit.of(request)
        audit.record_regardless()
        audit.add_detail(
            DecisionRelayedAudit(
                route=route,
                producer=caller.kind,
                checkpoints=facts.checkpoints,
                questions=facts.questions,
                contexts=facts.contexts,
                latency_ms=round((time.perf_counter() - started) * 1000, 3),
                status=answer.status,
                attempts=answer.attempts,
            )
        )
