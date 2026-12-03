"""`/v1/decisions`: Laya for cloud igni, relayed to the decisions service beside igni server."""

from fastapi import APIRouter, Depends, Request, Response

from app.security.producer import ProducerCaller, require_producer
from app.services.decisions.relay import DecisionsRelay
from app.services.decisions.relayed_answer import RelayedAnswer

router = APIRouter(prefix='/decisions')


def _response(answer: RelayedAnswer) -> Response:
    headers = {'retry-after': answer.retry_after} if answer.retry_after else None
    return Response(content=answer.body, status_code=answer.status, media_type='application/json', headers=headers)


@router.post('/predict')
async def predict(request: Request, _: ProducerCaller = Depends(require_producer)) -> Response:
    """The Bypass guard's question set on one checkpoint."""
    return _response(await DecisionsRelay().forward('predict', await request.body()))


@router.post('/decide')
async def decide(request: Request, _: ProducerCaller = Depends(require_producer)) -> Response:
    """An extension's decision on Laya's general checkpoints."""
    return _response(await DecisionsRelay().forward('decide', await request.body()))


@router.get('/health')
async def health(_: ProducerCaller = Depends(require_producer)) -> Response:
    """Whether the decisions service answers, and whether its model is loaded."""
    return _response(await DecisionsRelay().forward('health'))
