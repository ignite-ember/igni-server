"""A super admin's approval of the privileged paths a refused build named."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.api.base_v1.schema.vm_profiles import MAX_PRIVILEGED_PATHS


class ApproveBuildPaths(BaseModel):
    """The paths approved, exactly as the last build named them."""

    paths: list[Annotated[str, StringConstraints(min_length=1, max_length=512)]] = Field(
        min_length=1, max_length=MAX_PRIVILEGED_PATHS
    )
