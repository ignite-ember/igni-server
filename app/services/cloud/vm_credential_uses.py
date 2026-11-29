"""Why a VM presents its credential: a person, a scheduled run, or only to keep its token fresh."""

from __future__ import annotations

from enum import StrEnum

from app.services.identity.errors import OAuthError


class VmCredentialUse(StrEnum):
    """The `use` a `vm-credential` exchange may name; only a person's family heeds it."""

    #: A client was connected to the VM since its last exchange.
    CLIENT = 'client'
    #: A scheduled run finished successfully since its last exchange.
    SCHEDULED_RUN = 'scheduled_run'
    #: Only a renewal: nobody used the VM since its last exchange.
    NONE = 'none'

    @classmethod
    def of(cls, value: str | None) -> VmCredentialUse | None:
        """The use a form names; None when it names none; `invalid_request` for an unknown one."""
        if not value:
            return None
        try:
            return cls(value)
        except ValueError:
            raise OAuthError.invalid_request(f'use must be one of {", ".join(use.value for use in cls)}') from None

    @property
    def counts(self) -> bool:
        """Whether it moves the 90-day idle clock."""
        return self is not VmCredentialUse.NONE
