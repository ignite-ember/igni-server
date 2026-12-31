"""What the functions' feed reads and compares."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict


class FunctionMark(BaseModel):
    """A service marked `n` times since the feed last looked."""

    client_id: str
    n: int


class ListedFunction(BaseModel):
    """One function as the feed lists it."""

    model_config = ConfigDict(frozen=True)

    active: bool
    removed: bool
    uploaded_at: datetime
