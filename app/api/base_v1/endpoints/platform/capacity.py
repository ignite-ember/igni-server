"""The running limits for the gateway, resolved (`docs/service-identity.md` §11.5).

A platform token only. `since` is the revision the gateway holds: the
whole document when it moved, 304 when it did not within `wait` seconds.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.api.base_v1.schema.capacity_document import CapacityDocument
from app.security.platform_caller import PlatformCaller, require_platform
from app.services.cloud.capacity_document import CapacityDocuments

router = APIRouter()


@router.get(
    '/capacity',
    response_model=CapacityDocument,
    responses={304: {'description': 'The revision is still `since`'}, 400: {'description': '`since` is not digits'}},
)
async def capacity(
    since: str | None = Query(default=None, max_length=19, description='The revision held'),
    wait: float = Query(default=0, ge=0, le=30, description='Seconds to wait for a change when there is none'),
    _platform: PlatformCaller = Depends(require_platform),
) -> CapacityDocument | Response:
    if since is not None and not since.isdigit():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='since must be a revision: digits only')
    document = await CapacityDocuments().poll(int(since) if since is not None else None, wait=wait)
    if document is None:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED)
    return document
