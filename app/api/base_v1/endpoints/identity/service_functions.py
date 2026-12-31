"""A service's function packages, for the organisation its token names (`docs/service-identity.md` §23).

`PUT /v1/clients/{client_id}/functions/{sha256}` takes the `.tar.gz` as the
body. The hash is the package's identity: the same upload twice is one.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request, status

from app.api.base_v1.schema.audit_detail import FunctionAudit
from app.api.base_v1.schema.functions import UploadedFunction
from app.middlewares.request_audit import RequestAudit
from app.security.service_caller import require_service, ServiceCaller
from app.services.functions.function_package import FunctionPackage
from app.services.functions.refusals import FunctionRefusals
from app.services.functions.service_functions import ServiceFunctions

router = APIRouter(prefix='/clients/{client_id}/functions/{sha256}', tags=['Functions'])

Sha256 = Annotated[str, Path(pattern=r'^[0-9a-f]{64}$')]


async def own_service(client_id: str, caller: ServiceCaller = Depends(require_service)) -> ServiceCaller:
    """The service itself; another's functions are not found, whoever asks."""
    if client_id != caller.client_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such function')
    return caller


@router.put('', response_model=UploadedFunction)
async def upload_function(
    request: Request, sha256: Sha256, caller: ServiceCaller = Depends(own_service)
) -> UploadedFunction:
    content = bytearray()
    async for chunk in request.stream():
        content.extend(chunk)
        if len(content) > FunctionPackage.MAX_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f'A package may be at most {FunctionPackage.MAX_BYTES} bytes',
            )
    with FunctionRefusals():
        kept = await ServiceFunctions().upload(caller, sha256, bytes(content))
    _audit(request, sha256, kept.name, 'uploaded')
    return kept


@router.get('', response_model=UploadedFunction)
async def function_state(sha256: Sha256, caller: ServiceCaller = Depends(own_service)) -> UploadedFunction:
    """`uploaded`, `preparing`, `ready`, or `failed` with the reason."""
    with FunctionRefusals():
        return await ServiceFunctions().state(caller, sha256)


@router.delete('', status_code=status.HTTP_204_NO_CONTENT)
async def delete_function(request: Request, sha256: Sha256, caller: ServiceCaller = Depends(own_service)) -> None:
    """No new call from now on; its files go once running calls have ended."""
    with FunctionRefusals():
        name = await ServiceFunctions().remove(caller, sha256)
    _audit(request, sha256, name, 'deleted')


def _audit(request: Request, sha256: str, name: str, action: str) -> None:
    audit = RequestAudit.of(request)
    audit.set_target(target_type='service_function', target_id=sha256)
    audit.add_detail(FunctionAudit(name=name, action=action))
