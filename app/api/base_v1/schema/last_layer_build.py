"""A profile's last layer build, as the portal shows it."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.api.base_v1.schema.layer_build_report import LayerBuildRefusal, LayerBuildState
from app.api.base_v1.schema.needed_privileged_path import NeededPrivilegedPath


class LastLayerBuild(BaseModel):
    """The latest build the gateway reported for the profile, and the paths still waiting for a super admin."""

    layer_id: str
    packages_version: str
    state: LayerBuildState
    at: datetime
    node: str | None = None
    dropped: list[str] = Field(default_factory=list)
    privileged_paths: list[str] = Field(default_factory=list)
    refused: LayerBuildRefusal | None = None
    needs_privileged: list[NeededPrivilegedPath] = Field(default_factory=list)
    reason: str | None = None
    received_at: datetime
    started_at: datetime | None = None
    step: str | None = None
    awaiting_approval: list[NeededPrivilegedPath] = Field(default_factory=list)
