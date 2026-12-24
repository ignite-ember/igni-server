"""What the people using a workspace may open in it, as its VM profile says."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class WorkspaceAccess(BaseModel):
    """The two values igni reads from its signed pack and enforces in the workspace."""

    model_config = ConfigDict(frozen=True)

    #: Whether they may open a terminal.
    terminal: bool
    #: Whether they may browse and read its files.
    files: bool
