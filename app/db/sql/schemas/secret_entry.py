"""A secret as the levels are merged: where it is, its name and its kind, and never its value."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict

from app.db.sql.schemas.secret_scope import SecretScope


class SecretEntry(BaseModel):
    """One secret of one level."""

    model_config = ConfigDict(frozen=True)

    scope: SecretScope
    name: str
    sealed: bool
