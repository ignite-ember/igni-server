"""Why a person's VM is signed in: the person asked, or a scheduled task needs it."""

from __future__ import annotations

from enum import StrEnum

from app.db.sql.models.vm_credential import REUSED, REVOKED_BY_ADMIN, REVOKED_BY_PERSON
from app.services.identity.errors import OAuthError

#: The refusal's stable reason: only the person's own sign-in undoes the last revocation.
SIGN_IN_REQUIRED = 'sign_in_required'
#: Revocations somebody chose; an automatic bind never undoes them.
DELIBERATE_REVOCATIONS = frozenset({REVOKED_BY_ADMIN, REVOKED_BY_PERSON, REUSED})


class VmSignInOccasion(StrEnum):
    """The `occasion` a `vm-sign-in` may name; none is the person signing in themselves."""

    #: The gateway binding the VM for a scheduled task, with the person's live session.
    SCHEDULED_TASK = 'scheduled_task'

    @classmethod
    def of(cls, value: str | None) -> VmSignInOccasion | None:
        """The occasion a form names; None when it names none; `invalid_request` for an unknown one."""
        if not value:
            return None
        try:
            return cls(value)
        except ValueError:
            raise OAuthError.invalid_request(
                f'occasion must be {VmSignInOccasion.SCHEDULED_TASK.value} or left out'
            ) from None

    def allow_after(self, revoked_reason: str | None) -> None:
        """Refuse to undo a deliberate revocation of the person's latest family."""
        if revoked_reason in DELIBERATE_REVOCATIONS:
            raise OAuthError.invalid_grant(
                f'{SIGN_IN_REQUIRED}: this VM was signed out on purpose ({revoked_reason}); '
                'the person must sign it in again themselves',
                reason=SIGN_IN_REQUIRED,
            )
