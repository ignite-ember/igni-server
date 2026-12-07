"""The running limits as the gateway reads them: `GET /v1/platform/capacity`, every value resolved."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ServerCapacity(BaseModel):
    """The server's defaults: what an organisation without its own row gets."""

    max_running: int | None
    count_people: bool
    priority: int
    max_wait_s: int
    aging_step_s: int


class OrgCapacityEntry(BaseModel):
    """One organisation's effective values: its limit is the smaller of its own and its ceiling."""

    org_id: str
    max_running: int | None
    count_people: bool
    priority: int
    max_wait_s: int


class AppCapacityEntry(BaseModel):
    """An app with a limit or a priority of its own; null `max_running` is no app limit."""

    org_id: str
    app_id: str
    max_running: int | None
    priority: int


class ProfileCapacityEntry(BaseModel):
    """A profile with a limit of its own."""

    org_id: str
    profile_id: str
    max_running: int


class CapacityDocument(BaseModel):
    """The whole document, schema 1; `revision` is passed back as `?since=`."""

    model_config = ConfigDict(populate_by_name=True)

    version: Literal[1] = Field(default=1, alias='schema')
    revision: str
    server: ServerCapacity
    orgs: list[OrgCapacityEntry] = Field(default_factory=list, max_length=10_000)
    apps: list[AppCapacityEntry] = Field(default_factory=list, max_length=100_000)
    profiles: list[ProfileCapacityEntry] = Field(default_factory=list, max_length=100_000)
