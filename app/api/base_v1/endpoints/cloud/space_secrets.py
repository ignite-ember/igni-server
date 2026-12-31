"""`/v1/apps/{app_id}/spaces/{external_id}/secrets`: an app's secrets for one of its spaces.

The app's own token only, and only for its own spaces. Names go out,
values only come in; the space's VM gets them from `GET /v1/me/secrets`, but for
the sealed ones, which no VM gets.
"""

from fastapi import APIRouter, Depends, Path, Request, Response, status

from app.api.base_v1.schema.named_secrets import NamedSecretList, NamedSecretRecord, SecretValue
from app.api.base_v1.schema.spaces import EXTERNAL_ID_PATTERN
from app.api.base_v1.secret_route import SecretRoute
from app.middlewares.request_audit import RequestAudit
from app.security.producer import ProducerCaller, require_producer
from app.services.cloud.named_secrets import NamedSecrets
from app.services.cloud.secret_audit import SecretAudit
from app.services.cloud.secret_refusals import SecretRefusals
from app.services.cloud.secret_writes import SecretWrites

router = APIRouter(prefix='/apps/{app_id}/spaces/{external_id}/secrets', route_class=SecretRoute)

ExternalId = Path(pattern=EXTERNAL_ID_PATTERN, description="The app's own name for its user")


@router.get('', response_model=NamedSecretList)
async def space_secrets(
    app_id: str, external_id: str = ExternalId, caller: ProducerCaller = Depends(require_producer)
) -> NamedSecretList:
    """The space's secrets by name. Never a value."""
    org_id, scope = await NamedSecrets.space(caller, app_id, external_id)
    return await NamedSecrets().names(org_id, scope)


@router.put('/{name}', response_model=NamedSecretRecord)
async def put_space_secret(
    request: Request,
    response: Response,
    app_id: str,
    name: str,
    body: SecretValue,
    external_id: str = ExternalId,
    caller: ProducerCaller = Depends(require_producer),
) -> NamedSecretRecord:
    """201 with a new secret; 200 when it replaced the value of one already there."""
    RequestAudit.of(request).record_regardless()
    org_id, scope = await NamedSecrets.space(caller, app_id, external_id)
    with SecretRefusals():
        record, created = await SecretWrites().put(org_id, scope, name, body, by_user_id=None)
    SecretAudit.set(request, scope, record, created=created)
    if created:
        response.status_code = status.HTTP_201_CREATED
    return record


@router.delete('/{name}', status_code=status.HTTP_204_NO_CONTENT)
async def remove_space_secret(
    request: Request,
    app_id: str,
    name: str,
    external_id: str = ExternalId,
    caller: ProducerCaller = Depends(require_producer),
) -> Response:
    RequestAudit.of(request).record_regardless()
    org_id, scope = await NamedSecrets.space(caller, app_id, external_id)
    with SecretRefusals():
        await SecretWrites().remove(org_id, scope, name)
    SecretAudit.removed(request, scope, name)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
