"""One system a secret or a function may be used with: an exact host and a port."""

from __future__ import annotations

import ipaddress
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

#: The most addresses one secret or function package may name.
MAX_ADDRESSES = 32

_LABEL = re.compile(r'(?!-)[a-z0-9-]{1,63}(?<!-)')


class EndpointAddress(BaseModel):
    """`host` is a full DNS name or one IP address: never a wildcard, a range, a URL or the machine itself."""

    model_config = ConfigDict(frozen=True, extra='forbid')

    host: str = Field(min_length=1, max_length=255)
    port: int = Field(ge=1, le=65535)

    @field_validator('host')
    @classmethod
    def _host(cls, value: str) -> str:
        host = value.strip().lower().removesuffix('.')
        if '*' in host:
            raise ValueError(f'{value!r} is a wildcard: name each host')
        if '/' in host:
            raise ValueError(f'{value!r} is a URL or a range of addresses: name one host')
        try:
            address = ipaddress.ip_address(host.removeprefix('[').removesuffix(']'))
        except ValueError:
            return cls._name(value, host)
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        if address.is_loopback or address.is_link_local or address.is_unspecified or address.is_multicast:
            raise ValueError(f'{value!r} is not a system on the network')
        return str(address)

    @staticmethod
    def _name(value: str, host: str) -> str:
        labels = host.split('.')
        if len(host) > 253 or len(labels) < 2 or not all(_LABEL.fullmatch(label) for label in labels):
            raise ValueError(f'{value!r} is not a host name: give the full name, such as db.example.com')
        if labels[-1].isdigit() or labels[-1] == 'localhost':
            raise ValueError(f'{value!r} is not a host name or an address')
        return host

    def __str__(self) -> str:
        return f'[{self.host}]:{self.port}' if ':' in self.host else f'{self.host}:{self.port}'
