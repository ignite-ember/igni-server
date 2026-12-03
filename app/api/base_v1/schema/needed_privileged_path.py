"""A privileged path a layer build needed, and the package that owns it."""

from __future__ import annotations

from pydantic import BaseModel, Field


class NeededPrivilegedPath(BaseModel):
    """A path the build changed that the profile does not list, and its packages (comma-separated; null: the script)."""

    path: str = Field(min_length=1, max_length=512)
    package: str | None = Field(default=None, max_length=2000)
