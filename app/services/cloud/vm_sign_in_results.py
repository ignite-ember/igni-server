"""A person's VM signed in: the tokens it gets, and what the audit trail records of it."""

from __future__ import annotations

from pydantic import BaseModel

from app.services.cloud.vm_sign_in_occasions import VmSignInOccasion
from app.services.identity.token_requests import IssuedTokens


class VmSignInResult(BaseModel):
    """The tokens, whose VM it is, the family issued, and why it was signed in."""

    issued: IssuedTokens
    user_id: str
    org_id: str
    credential_id: str
    occasion: VmSignInOccasion | None = None
    #: The person's own further space whose VM was signed in (§17.7); None for their own VM.
    space_id: str | None = None
