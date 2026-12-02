"""Whose model connections a portal user sees and manages."""

from __future__ import annotations

from pydantic import BaseModel

from app.api.base_v1.schema.portal.user import PortalUser
from app.services.ai.backend import InferenceBackend


class ConnectionViewer(BaseModel):
    """An organisation admin sees its own and the shared connections; a super admin sees every one."""

    #: The organisation the user is acting in.
    org_id: str | None
    #: A super admin: sees every organisation's connections, and manages them and the shared ones.
    every_org: bool = False

    @classmethod
    def of(cls, user: PortalUser) -> ConnectionViewer:
        """The viewer *user* is."""
        return cls(org_id=user.org_id or None, every_org=user.is_super_admin)

    def sees(self, backend: InferenceBackend) -> bool:
        """Whether *backend* is listed for this viewer."""
        return self.sees_reach(backend.owner_org_id, backend.available_org_ids)

    def sees_reach(self, owner_org_id: str | None, available_org_ids: frozenset[str] | None) -> bool:
        """Whether a connection is visible: a super admin sees all, others what their organisation may use."""
        if not self.sees_owner(owner_org_id):
            return False
        if self.every_org or owner_org_id is not None or available_org_ids is None:
            return True
        return self.org_id in available_org_ids

    def sees_owner(self, owner_org_id: str | None) -> bool:
        """Whether a connection owned by *owner_org_id* (None: shared) is visible."""
        return self.every_org or owner_org_id is None or owner_org_id == self.org_id

    def manages_owner(self, owner_org_id: str | None) -> bool:
        """Whether a connection owned by *owner_org_id* may be changed: a super admin's any, an admin's own."""
        return self.every_org or (owner_org_id is not None and owner_org_id == self.org_id)
