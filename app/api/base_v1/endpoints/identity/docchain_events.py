"""DocChain's watch events: `POST /v1/docchain/watch-events` (`docs/docchain-decisions.md`).

No igni token: DocChain signs each call with the watch's webhook secret, and the signature is the authentication
(`DecisionEvents`). A call for no watch igni server keeps, or not signed for it, is 401 and says no more.
"""

from __future__ import annotations

from fastapi import APIRouter, Header, HTTPException, Request, status

from app.api.base_v1.schema.docchain_decisions import EventsTaken, MAX_BATCH_BYTES, WatchBatch
from app.services.docchain.decision_events import DecisionEvents, NotOurs, TooLarge, Unreadable

router = APIRouter()


@router.post(
    '/docchain/watch-events',
    response_model=EventsTaken,
    tags=['Directory'],
    openapi_extra={'requestBody': {'content': {'application/json': {'schema': WatchBatch.model_json_schema()}}}},
)
async def watch_events(
    request: Request,
    x_docchain_signature: str | None = Header(default=None),
) -> EventsTaken:
    """Events of igni's watch of decisions: each acted on once, however often it is sent."""
    body = await _body(request)
    watch_id = _watch_of(body)
    try:
        return await DecisionEvents().take(watch_id=watch_id, signature=x_docchain_signature, body=body)
    except NotOurs as refused:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Not signed for a watch kept here') from (
            refused
        )
    except Unreadable as unreadable:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail='Not a batch of watch events'
        ) from (unreadable)
    except TooLarge as large:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail='Too large') from large


async def _body(request: Request) -> bytes:
    """The raw bytes, as signed, read no further than the limit."""
    read = bytearray()
    async for chunk in request.stream():
        read += chunk
        if len(read) > MAX_BATCH_BYTES:
            raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail='Too large')
    return bytes(read)


def _watch_of(body: bytes) -> str:
    """The watch the call says it is for, read before the signature is checked only to find its secret."""
    try:
        return WatchBatch.model_validate_json(body).watch_id
    except ValueError as unreadable:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail='Not signed for a watch kept here') from (
            unreadable
        )
