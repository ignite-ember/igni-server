"""A stored connection with the organisation whose database holds it."""

from __future__ import annotations

from dataclasses import dataclass

from app.db.sql.models.inference_node import InferenceNode


@dataclass(frozen=True)
class OrgConnection:
    """The row, and the organisation it belongs to: the row itself does not say, its database does."""

    org_id: str
    node: InferenceNode
