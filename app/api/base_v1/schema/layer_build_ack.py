"""The server's answer to a layer build report."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class LayerBuildAck(BaseModel):
    """Whether the report became the profile's last build (false: an equal or newer one is held, or no such profile)."""

    layer_id: str
    at: datetime
    recorded: bool
