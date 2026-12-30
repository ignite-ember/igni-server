"""`/v1/me/docchain-asks`: igni in a person's further space records the DocChain asks it raises (SRV-6).

DocChain's decisions name the ask and its person, not where it was raised, so a decision on an ask from a further
space would wake the person's desktop or default VM instead (`docs/docchain-decisions.md`). Only the session a further
space's VM buys records here, and the space is the session's, never the body's. Not audited: it is bookkeeping igni
does for each ask, as a phone's push token is, and the ask itself is DocChain's record.
"""

from typing import Any

from fastapi import APIRouter, Depends, Path, Response, status
from fastapi.responses import JSONResponse

from app.security.producer import ProducerCaller, require_further_space
from app.services.docchain.ask_spaces import AskRecordedElsewhere, AskSpaces

router = APIRouter(prefix='/me/docchain-asks')

#: A DocChain document's slug, as its watch events name it.
SLUG_PATTERN = r'^[A-Za-z0-9_-]{1,128}$'

_RESPONSES: dict[int | str, dict[str, Any]] = {
    403: {'description': "Not a person's further space's VM: its asks already wake the person"},
    409: {'description': '`{"error": "ask_recorded_elsewhere", "detail": …}`: another space recorded this ask first'},
}


@router.put('/{slug}', status_code=status.HTTP_204_NO_CONTENT, responses=_RESPONSES)
async def record_ask(
    slug: str = Path(pattern=SLUG_PATTERN, description="The ask's document's slug in DocChain"),
    caller: ProducerCaller = Depends(require_further_space),
) -> Response:
    """The calling further space raised this DocChain ask, so a decision on it wakes the space.

    igni records each ask before DocChain can decide it. Recording it again
    is a no-op; the first space to record an ask keeps it.
    """
    try:
        await AskSpaces().record(caller, slug)
    except AskRecordedElsewhere:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={'error': 'ask_recorded_elsewhere', 'detail': 'Another space recorded this ask first'},
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
