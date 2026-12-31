"""One scope a named secret is attached to."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict

from app.db.sql.models.named_secret import SecretScopeKind


class SecretScope(BaseModel):
    """An organisation, group, app, VM profile, space or person, by its id."""

    model_config = ConfigDict(frozen=True)

    scope: SecretScopeKind
    scope_id: str
