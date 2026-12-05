"""The few facts a relayed decision's audit row keeps: which checkpoints, how many questions."""

from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel

from app.services.decisions.relayed_answer import RelayedAnswer
from app.services.decisions.targets import DecisionsRoute


class DecisionCallFacts(BaseModel):
    """Counts and checkpoint names read from one call and its answer; the texts are not kept."""

    checkpoints: list[str]
    questions: int
    contexts: int

    @classmethod
    def read(cls, route: DecisionsRoute, body: bytes, answer: RelayedAnswer) -> DecisionCallFacts:
        """`predict` names its checkpoint; `decide`'s are the ones Laya routed to, from its answer."""
        call = cls._json(body)
        if route == 'predict':
            model = call.get('model')
            return cls(
                checkpoints=[model] if isinstance(model, str) else [],
                questions=cls._count(call.get('questions')),
                contexts=1,
            )
        request = call.get('request')
        request = request if isinstance(request, dict) else {}
        return cls(
            checkpoints=cls._routed(answer) if answer.status == 200 else [],
            questions=cls._count(request.get('questions')),
            contexts=cls._count(request.get('contexts')),
        )

    @classmethod
    def _routed(cls, answer: RelayedAnswer) -> list[str]:
        results = cls._json(answer.body).get('results')
        models = {
            result['routing'].get('model')
            for result in (results if isinstance(results, list) else [])
            if isinstance(result, dict) and isinstance(result.get('routing'), dict)
        }
        return sorted(model for model in models if isinstance(model, str) and model)

    @staticmethod
    def _json(raw: bytes) -> dict[str, Any]:
        try:
            parsed = json.loads(raw or b'{}')
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}

    @staticmethod
    def _count(items: object) -> int:
        return len(items) if isinstance(items, list) else 0
