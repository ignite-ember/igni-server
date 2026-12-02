"""A portal-added connection as stored, with its chosen organisations and any change to them."""

from __future__ import annotations

from dataclasses import dataclass

from app.api.base_v1.schema.audit_detail import ConnectionAvailabilityAudit
from app.db.sql.models.inference_node import InferenceNode


@dataclass(frozen=True)
class ConnectionSaved:
    """The row, the organisations chosen for it, and what its availability was changed from, if it was."""

    node: InferenceNode
    available_org_ids: list[str]
    availability_change: ConnectionAvailabilityAudit | None = None
