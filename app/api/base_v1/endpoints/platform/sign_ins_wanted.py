"""The node agent says a person's scheduled runs wait for them to sign in (`docs/service-identity.md` §16).

A platform token. igni server tells the person — once per revoked VM
credential — unless they are no active member of that life of the VM,
their group runs igni only on their computers (409), or they are signed
in already. Nothing here issues a token or a credential.
"""

from fastapi import APIRouter, Depends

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
