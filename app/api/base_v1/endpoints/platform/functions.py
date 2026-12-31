"""Fleet preparing functions: what to prepare or stop, the package, and how it went (`docs/service-identity.md` §23)."""

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.base_v1.endpoints.identity.service_functions import Sha256
from app.api.base_v1.schema.functions import FunctionFeedPage, FunctionStateReport
from app.security.platform_caller import PlatformCaller, require_platform
from app.services.functions.function_feed import FunctionFeed
from app.services.functions.refusals import FunctionRefusals
from app.services.functions.service_functions import FunctionPreparation

router = APIRouter()


@router.get('/functions', response_model=FunctionFeedPage)
async def functions(
    since: str | None = Query(default=None, max_length=40),
    limit: int = Query(default=500, ge=1, le=1000),
    wait: float = Query(default=0, ge=0, le=30, description='Seconds to wait for a change when there is none'),
    _platform: PlatformCaller = Depends(require_platform),
) -> FunctionFeedPage:
    """Every function of every organisation that changed after `since`, oldest change first."""
    return await FunctionFeed().page(since, limit=limit, wait=wait)


@router.get('/orgs/{org_id}/functions/{client_id}/{sha256}/package')
async def function_package(
    org_id: str, client_id: str, sha256: Sha256, _platform: PlatformCaller = Depends(require_platform)
) -> Response:
    """The `.tar.gz` as uploaded: its SHA-256 is the one in the path."""
    with FunctionRefusals():
        content = await FunctionPreparation().package(org_id, client_id, sha256)
    return Response(content=content, media_type='application/gzip')


@router.put('/orgs/{org_id}/functions/{client_id}/{sha256}/state', status_code=status.HTTP_204_NO_CONTENT)
async def report_function_state(
    org_id: str,
    client_id: str,
    sha256: Sha256,
    body: FunctionStateReport,
    _platform: PlatformCaller = Depends(require_platform),
) -> None:
    with FunctionRefusals():
        await FunctionPreparation().report(org_id, client_id, sha256, body)
