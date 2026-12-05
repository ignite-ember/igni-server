"""`/v1/decisions`: Laya for cloud igni, relayed to the decisions service beside igni server."""

import time
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response

from app.observability.meters import IgniMeters
from app.observability.schemas import DecisionRelayReading
from app.observability.span_tags import SpanTags
from app.security.producer import ProducerCaller, require_producer
from app.services.decisions.relay import DecisionsRelay
from app.services.decisions.relay_audit import DecisionsRelayAudit
from app.services.decisions.relayed_answer import RelayedAnswer

router = APIRouter(prefix='/decisions')


def _observe(
    caller: ProducerCaller, route: Literal['predict', 'decide'], answer: RelayedAnswer, started: float
) -> None:
    reading = DecisionRelayReading(
        org_id=caller.org_id,
        producer_kind=caller.kind,
        route=route,
        status=answer.status,
        attempts=answer.attempts,
        duration_s=time.perf_counter() - started,
    )
    IgniMeters().decision_relayed(reading)
    SpanTags.decision(reading, producer_id=caller.id)


def _response(answer: RelayedAnswer) -> Response:
    headers = {'retry-after': answer.retry_after} if answer.retry_after else None
    return Response(content=answer.body, status_code=answer.status, media_type='application/json', headers=headers)


@router.post('/predict')
async def predict(request: Request, caller: ProducerCaller = Depends(require_producer)) -> Response:
    """The Bypass guard's question set on one checkpoint."""
    body, started = await request.body(), time.perf_counter()
    answer = await DecisionsRelay().forward('predict', body)
    DecisionsRelayAudit.note(request, caller, 'predict', body, answer, started)
    _observe(caller, 'predict', answer, started)
    return _response(answer)


@router.post('/decide')
async def decide(request: Request, caller: ProducerCaller = Depends(require_producer)) -> Response:
    """An extension's decision on Laya's general checkpoints."""
    body, started = await request.body(), time.perf_counter()
    answer = await DecisionsRelay().forward('decide', body)
    DecisionsRelayAudit.note(request, caller, 'decide', body, answer, started)
    _observe(caller, 'decide', answer, started)
    return _response(answer)


@router.get('/health')
async def health(_: ProducerCaller = Depends(require_producer)) -> Response:
    """Whether the decisions service answers, and whether its model is loaded."""
    return _response(await DecisionsRelay().forward('health'))
