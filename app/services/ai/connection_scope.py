"""Who a model connection serves: every organisation, or the one that owns it."""

from enum import StrEnum


class ConnectionScope(StrEnum):
    """A connection's scope; an organisation's own is preferred over a shared one serving the same model."""

    #: The super admin's: serves every organisation on the install.
    SHARED = 'shared'
    #: One organisation's: only its admins see it, and only its traffic is routed to it.
    ORGANIZATION = 'organization'

    @classmethod
    def of(cls, owner_org_id: str | None) -> 'ConnectionScope':
        """The scope a connection owned by *owner_org_id* has; no owner is shared."""
        return cls.SHARED if owner_org_id is None else cls.ORGANIZATION
