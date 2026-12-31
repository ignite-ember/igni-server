"""`function.json`: what a function package says about itself."""

from __future__ import annotations

import keyword
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.api.base_v1.schema.endpoint_address import EndpointAddress, MAX_ADDRESSES
from app.services.cloud.secret_errors import SecretRefused
from app.services.cloud.secret_rules import SecretRules

MAX_HANDLERS = 100
MAX_SECRETS = 32
MAX_APT = 32

_HANDLER = re.compile(r'[A-Za-z][A-Za-z0-9_]{0,63}')
#: Debian's own rule for a package name; no version, option or file.
_APT = re.compile(r'[a-z0-9][a-z0-9+.-]{1,63}')


class FunctionManifest(BaseModel):
    """Checked in full on upload; a field igni does not know is refused, not ignored."""

    model_config = ConfigDict(frozen=True, extra='forbid')

    schema_: Literal[1] = Field(alias='schema')
    name: str = Field(pattern=r'^[a-z][a-z0-9-]{0,62}$')
    #: The functions of `main.py` a call may name.
    handlers: list[str] = Field(min_length=1, max_length=MAX_HANDLERS)
    addresses: list[EndpointAddress] = Field(default_factory=list, max_length=MAX_ADDRESSES)
    #: The sealed secrets a call may use, by name.
    secrets: list[str] = Field(default_factory=list, max_length=MAX_SECRETS)
    #: Debian packages the code needs beside its Python libraries.
    apt: list[str] = Field(default_factory=list, max_length=MAX_APT)
    memory_mb: int = Field(default=256, ge=128, le=1024)
    timeout_s: int = Field(default=10, ge=1, le=120)
    max_output_kb: int = Field(default=256, ge=1, le=1024)

    @field_validator('handlers', 'addresses', 'secrets', 'apt')
    @classmethod
    def _once_each(cls, value: list[object]) -> list[object]:
        if len(set(value)) != len(value):
            raise ValueError('names something twice')
        return value

    @field_validator('handlers')
    @classmethod
    def _handlers(cls, value: list[str]) -> list[str]:
        for name in value:
            if not _HANDLER.fullmatch(name) or keyword.iskeyword(name):
                raise ValueError(f'{name!r} cannot be the name of a handler')
        return value

    @field_validator('secrets')
    @classmethod
    def _secrets(cls, value: list[str]) -> list[str]:
        for name in value:
            try:
                SecretRules.name(name)
            except SecretRefused as exc:
                raise ValueError(f'{name!r}: {exc}') from exc
        return value

    @field_validator('apt')
    @classmethod
    def _apt(cls, value: list[str]) -> list[str]:
        for name in value:
            if not _APT.fullmatch(name):
                raise ValueError(f'{name!r} is not the name of a Debian package')
        return value
