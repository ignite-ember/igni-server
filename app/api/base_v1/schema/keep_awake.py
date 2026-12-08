"""Pydantic schemas for the keep-awake window (`docs/service-identity.md` §11.3, §12).

A workspace's VM is held awake until a deadline: the node agent does not
pause or suspend it before then. The window is asked for explicitly and
travels to the gateway on the producers feed.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

#: Whose VM a window is for: the app's own, or one of its spaces'.
KeepAwakeKind = Literal['app', 'space']


class KeepAwakeRequest(BaseModel):
    """What an app asks for: how long its VM stays awake."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    seconds: int = Field(ge=1)
    """How long the VM stays awake, in seconds."""


class KeepAwakeProducer(BaseModel):
    """Whose VM the window is for."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    kind: KeepAwakeKind
    """`app` for the app's own VM, `space` for one of its spaces'."""
    id: str
    """The producer's id: the app's own, or the space's own — not the external id."""


class KeepAwakeWindow(BaseModel):
    """The window igni server holds: whose VM, and until when."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    producer: KeepAwakeProducer
    """Whose VM the window is for."""
    keep_awake_until: datetime
    """When the VM stays awake until."""
    seconds: int
    """The whole seconds the window has left."""


class KeptAwake(BaseModel):
    """One workspace of an organisation that is held awake."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    kind: KeepAwakeKind
    """`app` for the app's own VM, `space` for one of its spaces'."""
    id: str
    """The producer's id: the app's own, or the space's own."""
    keep_awake_until: datetime
    """When the VM stays awake until."""
    seconds: int
    """The whole seconds the window has left."""
    name: str | None = None
    """What the workspace is called, when igni server knows."""


class KeepAwakeList(BaseModel):
    """The organisation's workspaces that are held awake."""

    model_config = ConfigDict(use_attribute_docstrings=True)

    workspaces: list[KeptAwake]
    """Every producer whose window is still to come."""
    max_keep_awake_s: int
    """The longest window a workspace of this organisation may be held awake for."""
