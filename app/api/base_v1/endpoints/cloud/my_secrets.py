"""`/v1/me/secrets`: the named secrets igni in a cloud VM puts in its agents' shell environment, and the jobs that
name them (`PUT /v1/me/secrets/uses`).

The only route that returns a secret's value. A space gets its app's VM
profile's, its app's group's, its app's and its own; an app its profile's,
its group's and its own; a person, only from their cloud VM's session,
their profile's, their group's and their own. A later scope's value
replaces an earlier one's of the same name. A person's session on their
own computer gets none.

Every read is audited, a GET though it is: the producer and the names it
got, never a value.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.base_v1.schema.named_secrets import SecretUsesReport, SecretUsesStored, VmSecretSet
from app.middlewares.request_audit import RequestAudit
from app.security.producer import in_a_vm, ProducerCaller, require_producer
from app.services.auth.jwt_service import PERSON
from app.services.cloud.named_secrets import NamedSecrets
from app.services.cloud.secret_audit import SecretAudit
from app.services.cloud.vm_profile_refusals import VmProfileRefusals

router = APIRouter(prefix='/me/secrets')


@router.get('', response_model=VmSecretSet)
async def my_secrets(
    request: Request,
    response: Response,
    caller: ProducerCaller = Depends(require_producer),
    vm: bool = Depends(in_a_vm),
) -> VmSecretSet:
    response.headers['Cache-Control'] = 'no-store'
    RequestAudit.of(request).record_regardless()
    with VmProfileRefusals():
        secrets = await NamedSecrets().for_vm(caller, in_a_vm=vm)
    SecretAudit.read(request, caller, secrets)
    return secrets


@router.put('/uses', response_model=SecretUsesStored)
async def report_secret_uses(
    request: Request,
    body: SecretUsesReport,
    caller: ProducerCaller = Depends(require_producer),
    vm: bool = Depends(in_a_vm),
) -> SecretUsesStored:
    """The scheduled tasks and workflows in this VM that limit their runs to named secrets. Names only, never values.

    Replaces what the VM reported before; the portal shows each beside the secrets it names.
    """
    if caller.kind == PERSON and not vm:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='Only a cloud VM reports the jobs it runs')
    RequestAudit.of(request).set_target(target_type=caller.kind, target_id=caller.id)
    return SecretUsesStored(stored=await NamedSecrets().report_uses(caller, body))
