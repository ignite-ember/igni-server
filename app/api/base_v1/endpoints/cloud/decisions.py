"""`/v1/decisions`: Laya for cloud igni, relayed to the decisions service beside igni server."""

import time

from fastapi import APIRouter, Depends, Request, Response

from app.security.producer import ProducerCaller, require_producer
from app.services.decisions.relay import DecisionsRelay
from app.services.decisions.relay_audit import DecisionsRelayAudit
from app.services.decisions.relayed_answer import RelayedAnswer

router = APIRouter(prefix='/decisions')


def _response(answer: RelayedAnswer) -> Response:
    headers = {'retry-after': answer.retry_after} if answer.retry_after else None
    return Response(content=answer.body, status_code=answer.status, media_type='application/json', headers=headers)


@router.post('/predict')
async def predict(request: Request, caller: ProducerCaller = Depends(require_producer)) -> Response:
    """The Bypass guard's question set on one checkpoint."""
    body, started = await request.body(), time.perf_counter()
    answer = await DecisionsRelay().forward('predict', body)
    DecisionsRelayAudit.note(request, caller, 'predict', body, answer, started)
    return _response(answer)


@router.post('/decide')
async def decide(request: Request, caller: ProducerCaller = Depends(require_producer)) -> Response:
    """An extension's decision on Laya's general checkpoints."""
    body, started = await request.body(), time.perf_counter()
    answer = await DecisionsRelay().forward('decide', body)
    DecisionsRelayAudit.note(request, caller, 'decide', body, answer, started)
    return _response(answer)


@router.get('/health')
async def health(_: ProducerCaller = Depends(require_producer)) -> Response:
    """Whether the decisions service answers, and whether its model is loaded."""
    return _response(await DecisionsRelay().forward('health'))
