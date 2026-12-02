"""A VM profile as saved, with the privileged paths it had before, for the audit trail."""

from __future__ import annotations

from pydantic import BaseModel, Field

from app.api.base_v1.schema.vm_profiles import VmProfileResponse


class VmProfileSaved(BaseModel):
    """The saved profile and its `privileged_paths` before the save (empty for a new one)."""

    profile: VmProfileResponse
    privileged_paths_before: list[str] = Field(default_factory=list)
