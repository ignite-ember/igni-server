"""What the fleet services answer with, and the refusals they raise.

Separate from the services so a router can catch a refusal by name and a
schema can project a snapshot without importing the classes that build
them.
"""

from pydantic import BaseModel

from app.services.ai.providers.kinds import BackendKind
from app.services.ai.schemas import BackendStatus


class FleetSnapshot(BaseModel):
    """Every node with its load, and the totals over what can take work."""

    nodes: list[BackendStatus]
    total_in_flight: int
    total_capacity: int

    @classmethod
    def of(cls, statuses: list[BackendStatus]) -> 'FleetSnapshot':
        """Total over the nodes that are serving.

        A drained node's capacity is not capacity — counting it overstates
        the number an operator reads to decide whether they need another
        GPU. Its own row still shows its in-flight count, which is what you
        watch fall to zero before doing maintenance on it.
        """
        serving = [s for s in statuses if s.drain is None]
        return cls(
            nodes=statuses,
            total_in_flight=sum(s.in_flight for s in serving),
            total_capacity=sum(s.max_concurrent for s in serving),
        )

    @property
    def utilization(self) -> float:
        return self.total_in_flight / self.total_capacity if self.total_capacity else 0.0


class ConnectionNameTaken(Exception):
    """One of the organisation's connections already has this name."""

    def __init__(self, name: str) -> None:
        super().__init__(f'This organisation already has a connection called {name!r}. Choose a different name.')
        self.name = name


class NodeNotAdded(LookupError):
    """No node under this id was added from the portal.

    A registered or statically-configured node may well exist under it;
    those are defined elsewhere and cannot be edited here.
    """

    def __init__(self, node_id: str) -> None:
        super().__init__(f'No node {node_id!r} was added here')
        self.node_id = node_id


class NodeDefinitionInvalid(ValueError):
    """A node, as added or as edited, is one the router cannot use; nothing was written."""

    def __init__(self, node_id: str, *, reason: str, adding: bool = False) -> None:
        super().__init__(f"Node '{node_id}' was not {'added' if adding else 'changed'}: {reason}")
        self.node_id = node_id


class NodeNotServing(LookupError):
    """Nothing serves under this id, from any source."""

    def __init__(self, node_id: str) -> None:
        super().__init__(f'No inference node {node_id!r} is serving this deployment')
        self.node_id = node_id


class ModelsNotListed(ValueError):
    """The connection's provider does not list its models (Vertex AI, Azure): each is added by id and tested."""

    def __init__(self, node_id: str, *, kind: BackendKind) -> None:
        super().__init__(
            f'Connection {node_id!r} is on {kind.value}, whose provider does not list its models: add each by its id '
            'and test it'
        )
        self.node_id = node_id


class SharedConnectionReadOnly(PermissionError):
    """An organisation admin tried to stop a backend the server's operator defined: only a super admin may."""

    def __init__(self, node_id: str) -> None:
        super().__init__(
            f"Backend {node_id!r} is defined in the server's configuration, not the portal: only a super admin "
            'can stop it serving'
        )
        self.node_id = node_id


class ScopeNotAllowed(PermissionError):
    """A connection added with a scope or an owner the user may not give it."""


class OwnerOrgUnknown(LookupError):
    """A super admin named an organisation to own a connection that does not exist."""

    def __init__(self, org_id: str) -> None:
        super().__init__(f'No organisation {org_id!r}')
        self.org_id = org_id


class OrgConnectionRefused(ValueError):
    """An organisation's own connection that would use the install's identity or reach the server itself."""
