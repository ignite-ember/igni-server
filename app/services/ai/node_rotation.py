"""Taking a node out of rotation, and putting it back.

Works for any node, however it got here — registered, added from the
portal, or named in the static config. Edit and remove change a node's
*definition*, which only its owner can do; draining changes routing,
which is this deployment's own business, and an operator draining a GPU
during an incident should not first have to work out how it arrived.

A super admin drains and resumes any node. An organisation admin drains
and resumes only its own connections: a shared one it sees is refused, and
another organisation's, or a shared one its organisation is not chosen
for, answers as a node that does not exist.
"""

import logging

from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.inference_nodes import InferenceNodeDB
from app.services.ai.backend import InferenceBackend
from app.services.ai.backend_provider import BackendConfigError
from app.services.ai.connection_viewer import ConnectionViewer
from app.services.ai.fleet_schemas import NodeNotServing, SharedConnectionReadOnly
from app.services.ai.node_drain import NodeDrain, NodeDrainRegistry
from app.services.ai.pool_manager import PoolManager

logger = logging.getLogger(__name__)


class NodeRotation:
    """Drain and resume, over the registry routing reads on every acquire."""

    def __init__(
        self,
        *,
        manager: PoolManager | None = None,
        drains: NodeDrainRegistry | None = None,
        nodes: InferenceNodeDB | None = None,
    ) -> None:
        self._manager = manager or PoolManager()
        self._drains = drains or self._manager.get_pool().drains
        self._nodes = nodes or InferenceNodeDB()

    async def drain(self, node_id: str, *, by: PortalUser, reason: str | None = None) -> NodeDrain:
        """Stop routing new requests to the node; in-flight ones finish on it.

        Raises `NodeNotServing` for an id nothing serves — or that *by*
        may not see — because a drain on a typo is a decision that silently
        applies to nothing and looks like it worked; `SharedConnectionReadOnly`
        for an organisation admin draining a shared node it sees. Nothing to
        invalidate: the drain is read on every acquire rather than baked
        into the cached backend list.
        """
        served = await self._served(node_id)
        if served is None:
            raise NodeNotServing(node_id)
        if isinstance(served, InferenceBackend):
            self._refuse_unless_managed(node_id, served.owner_org_id, served.available_org_ids, by=by)
        elif not by.is_super_admin:
            # The backend list could not be read: only a super admin drains blind.
            raise NodeNotServing(node_id)
        record = await self._drains.drain(node_id, by=by.user_id, by_email=by.email, reason=reason)
        logger.info('Admin %s drained inference node %s', by.user_id, node_id)
        return record

    async def resume(self, node_id: str, *, by: PortalUser) -> None:
        """Let the node serve again.

        Not drained is success, and for a super admin the node need not
        exist: clearing a drain left behind by a node that is gone is
        exactly the tidy-up somebody would want. An organisation admin
        resumes only its own connections, served or switched off.
        """
        if not by.is_super_admin:
            await self._refuse_resume(node_id, by=by)
        await self._drains.resume(node_id)
        logger.info('Admin %s resumed inference node %s', by.user_id, node_id)

    async def _refuse_resume(self, node_id: str, *, by: PortalUser) -> None:
        served = await self._served(node_id)
        if isinstance(served, InferenceBackend):
            self._refuse_unless_managed(node_id, served.owner_org_id, served.available_org_ids, by=by)
            return
        stored = await self._nodes.get_by_node_id(node_id)
        if stored is None:
            raise NodeNotServing(node_id)
        self._refuse_unless_managed(node_id, stored.owner_org_id, await self._nodes.reach_of(stored), by=by)

    @staticmethod
    def _refuse_unless_managed(
        node_id: str, owner_org_id: str | None, available_org_ids: frozenset[str] | None, *, by: PortalUser
    ) -> None:
        viewer = ConnectionViewer.of(by)
        if not viewer.sees_reach(owner_org_id, available_org_ids):
            raise NodeNotServing(node_id)
        if not viewer.manages_owner(owner_org_id):
            raise SharedConnectionReadOnly(node_id)

    async def _served(self, node_id: str) -> InferenceBackend | bool | None:
        """The backend serving under this id; None when none does; True when the list could not be read.

        The provider already degrades a failed registry or database read to
        the sources it could read. If the config file itself cannot be
        read, allow a super admin's drain rather than refuse it: refusing to
        stop a node during whatever is going on is the worse error of the two.
        """
        try:
            backends = await self._manager.provider.load()
        except BackendConfigError:
            return None
        except OSError as exc:
            logger.warning('Could not read the backend list to check %s exists; draining anyway: %s', node_id, exc)
            return True
        return next((backend for backend in backends if backend.id == node_id), None)
