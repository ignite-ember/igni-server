"""The node agent's report that a person's scheduled runs wait for them to sign in."""

from __future__ import annotations

from pydantic import BaseModel, Field


class SignInWantedBody(BaseModel):
    """Which life of the person's VM is waiting, and how many runs wait in it."""

    incarnation: str = Field(min_length=1, max_length=200)
    #: Scheduled runs due and held until the VM is signed in again.
    waiting: int = Field(default=0, ge=0, le=10_000)
