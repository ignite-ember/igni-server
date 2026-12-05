"""Whose model connections a portal user sees and manages."""

from __future__ import annotations

from pydantic import BaseModel

from app.api.base_v1.schema.portal.user import PortalUser
from app.services.ai.backend import InferenceBackend


class ConnectionViewer(BaseModel):
    """An organisation admin sees its own organisation's connections; a super admin sees every one.

    A backend the operator defined outside the portal (the static list, a registered node) has no owner:
    every admin sees it, and only a super admin may stop it serving.
    """

    #: The organisation the user is acting in.
    org_id: str | None
    #: A super admin: sees and changes every organisation's connections.
    every_org: bool = False

    @classmethod
    def of(cls, user: PortalUser) -> ConnectionViewer:
        """The viewer *user* is."""
        return cls(org_id=user.org_id or None, every_org=user.is_super_admin)

    def sees(self, backend: InferenceBackend) -> bool:
        """Whether *backend* is listed for this viewer."""
        return self.sees_owner(backend.owner_org_id)

    def sees_owner(self, owner_org_id: str | None) -> bool:
        """Whether a connection owned by *owner_org_id* (None: the operator's) is visible."""
        return self.every_org or owner_org_id is None or owner_org_id == self.org_id

    def manages_owner(self, owner_org_id: str | None) -> bool:
        """Whether a connection owned by *owner_org_id* may be changed: a super admin's any, an admin's own."""
        return self.every_org or (owner_org_id is not None and owner_org_id == self.org_id)
