"""What the gateway reports when a profile's layer build finishes."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.api.base_v1.schema.needed_privileged_path import NeededPrivilegedPath

LayerBuildState = Literal['ready', 'failed', 'building']
LayerBuildRefusal = Literal['R3', 'R5']


class LayerBuildReport(BaseModel):
    """One build of a profile's layer: it finished, or it is still running."""

    layer_id: str = Field(min_length=1, max_length=200)
    org_id: str = Field(min_length=1, max_length=64)
    profile_id: str = Field(min_length=1, max_length=64)
    packages_version: str = Field(min_length=1, max_length=200)
    state: LayerBuildState
    at: datetime
    node: str | None = Field(default=None, max_length=200)
    dropped: list[str] = Field(default_factory=list, max_length=10_000)
    privileged_paths: list[str] = Field(default_factory=list, max_length=1_000)
    refused: LayerBuildRefusal | None = None
    needs_privileged: list[NeededPrivilegedPath] = Field(default_factory=list, max_length=1_000)
    reason: str | None = Field(default=None, max_length=2000)
    #: When a build that is still running started, and the step it is in.
    started_at: datetime | None = None
    step: str | None = Field(default=None, max_length=64)
