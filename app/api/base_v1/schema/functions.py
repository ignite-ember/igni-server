"""Function packages over the API: to the service that uploads them, an organisation's admin, and Fleet."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.api.base_v1.schema.endpoint_address import EndpointAddress, MAX_ADDRESSES
from app.api.base_v1.schema.function_manifest import FunctionManifest
from app.db.sql.models.service_function import FAILED, FunctionState

MAX_REASON = 2000


class UploadedFunction(BaseModel):
    """`PUT` and `GET /v1/clients/{client_id}/functions/{sha256}`, answered."""

    sha256: str
    name: str
    state: FunctionState
    reason: str | None = None
    """Why it could not be prepared, when `state` is `failed`."""
    uploaded_at: datetime
    stopped: bool = False
    """An admin of the organisation stopped every function of this service."""


class OrganisationFunction(BaseModel):
    """One function as the organisation's admin sees it."""

    sha256: str
    name: str
    state: FunctionState
    reason: str | None = None
    uploaded_at: datetime
    size: int
    handlers: list[str]
    addresses: list[EndpointAddress]
    secrets: list[str]
    apt: list[str]
    memory_mb: int
    timeout_s: int

    @classmethod
    def described(cls, manifest: FunctionManifest, **stored: object) -> OrganisationFunction:
        said = manifest.model_dump(
            include={'name', 'handlers', 'addresses', 'secrets', 'apt', 'memory_mb', 'timeout_s'}
        )
        return cls.model_validate({**said, **stored})


class OrganisationFunctions(BaseModel):
    """Everything one service may run in this organisation, newest first."""

    functions: list[OrganisationFunction] = Field(default_factory=list)
    stopped: bool = False
    addresses: list[EndpointAddress] = Field(default_factory=list)
    """Systems its functions may reach though no sealed secret names them."""


class FunctionsStoppedBody(BaseModel):
    model_config = ConfigDict(extra='forbid')

    stopped: bool


class FunctionAddressesBody(BaseModel):
    model_config = ConfigDict(extra='forbid')

    addresses: list[EndpointAddress] = Field(max_length=MAX_ADDRESSES)

    @field_validator('addresses')
    @classmethod
    def _once_each(cls, value: list[EndpointAddress]) -> list[EndpointAddress]:
        return list(dict.fromkeys(value))


class FunctionFeedItem(BaseModel):
    """One function as it is now."""

    org_id: str
    client_id: str
    sha256: str
    active: bool
    """Calls may start. False: end those that run."""
    removed: bool
    """Deleted, or its organisation is: delete what was prepared for it."""
    uploaded_at: datetime
    """A new time asks for it to be prepared again."""


class FunctionFeedPage(BaseModel):
    functions: list[FunctionFeedItem]
    cursor: str


class FunctionStateReport(BaseModel):
    """What Fleet says of a package it prepares."""

    model_config = ConfigDict(extra='forbid')

    state: Literal['preparing', 'ready', 'failed']
    reason: str | None = Field(default=None, min_length=1, max_length=MAX_REASON)

    @model_validator(mode='after')
    def _reason(self) -> FunctionStateReport:
        if (self.state == FAILED) != (self.reason is not None):
            raise ValueError('a reason goes with failed, and only with it')
        return self
