"""A person's scheduled runs and their VM's sign-in (`docs/service-identity.md` §16).

A platform token.

* `.../sign-in-wanted`: the node agent says scheduled runs wait for the
  person to sign in. igni server tells them — once per revoked VM
  credential — unless they are no active member of that life of the VM,
  their group runs igni only on their computers (409), or they are signed
  in already.
* `.../scheduled-sign-in/check`: the gateway asks whether it may bind the
  VM for a scheduled task with the person's live session: 204, 404 for no
  active member, 409 after a revocation somebody chose.

Nothing here issues a token or a credential.
"""

from fastapi import APIRouter, Depends, Response, status

from app.api.base_v1.schema.sign_in_wanted import SignInWantedBody
from app.api.base_v1.schema.sign_in_wanted_answer import SignInWantedAnswer
from app.security.platform_caller import PlatformCaller, require_platform
from app.services.cloud.scheduled_sign_ins import ScheduledSignIns

router = APIRouter()


@router.post('/orgs/{org_id}/producers/person/{user_id}/sign-in-wanted', response_model=SignInWantedAnswer)
async def sign_in_wanted(
    org_id: str,
    user_id: str,
    body: SignInWantedBody,
    platform: PlatformCaller = Depends(require_platform),
) -> SignInWantedAnswer:
    """Tell the person their scheduled runs wait for them; 404 for anybody who is no active member."""
    return await ScheduledSignIns().wanted(org_id, user_id, body, by_client_id=platform.client_id)


@router.post(
    '/orgs/{org_id}/producers/person/{user_id}/scheduled-sign-in/check', status_code=status.HTTP_204_NO_CONTENT
)
async def scheduled_sign_in_check(
    org_id: str,
    user_id: str,
    _platform: PlatformCaller = Depends(require_platform),
) -> Response:
    """204 when the VM may be bound for a scheduled task now; 409 after a revocation somebody chose."""
    await ScheduledSignIns().check(org_id, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
