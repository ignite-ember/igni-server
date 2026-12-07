"""Shapes the running limits' tenant store returns."""

from __future__ import annotations

from pydantic import BaseModel


class StoredAppLimit(BaseModel):
    """An app's own limit and priority, as stored; null inherits."""

    app_id: str
    max_running: int | None = None
    priority: int | None = None


class StoredProfileLimit(BaseModel):
    """A profile's own limit, as stored; null is none."""

    profile_id: str
    max_running: int | None = None
