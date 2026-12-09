"""What one `GET {base_url}/models` came to: a health verdict, and the parsed body when there was one."""

from __future__ import annotations

from pydantic import BaseModel

from app.services.ai.schemas import NodeHealth


class ModelsEndpointAnswer(BaseModel):
    """The verdict, and the body both callers want: discovery lists it, the health check compares it."""

    health: NodeHealth
    #: The JSON the node answered with; None when it did not answer with JSON, or at all.
    payload: object | None = None
