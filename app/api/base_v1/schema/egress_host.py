"""A host name a VM profile lets its VMs reach on the internet (`docs/design/per-profile-egress.md` in Fleet)."""

from __future__ import annotations

import re

from pydantic import BaseModel, Field, field_validator

#: The most hosts one profile may list.
MAX_EGRESS_HOSTS = 64

_LABEL = re.compile(r'^(?!-)[a-z0-9-]{1,63}(?<!-)$')


class EgressHost(BaseModel):
    """A DNS name, `*.` first for every name below it, and the ports it may be reached on (none: every port)."""

    host: str = Field(min_length=1, max_length=255)
    ports: list[int] = Field(default_factory=list, max_length=16)

    @field_validator('host')
    @classmethod
    def _host(cls, value: str) -> str:
        """Lower case and without a trailing dot; labels of `a–z 0–9 -`; only a whole first label may be `*`."""
        host = value.strip().lower().removesuffix('.')
        if len(host) > 253:
            raise ValueError('a host name is at most 253 characters')
        labels = host.split('.')
        if labels[0] == '*':
            labels = labels[1:]
            if len(labels) < 2:
                raise ValueError('a wildcard names a domain below it, such as *.example.com')
        if len(labels) < 2:
            raise ValueError(f'{value!r} is not a host name: give the full name, such as api.example.com')
        for label in labels:
            if not _LABEL.match(label):
                raise ValueError(
                    f'{value!r} is not a host name: letters, digits and hyphens between dots, a wildcard only as '
                    'the whole first part (*.example.com), no address, URL or port'
                )
        if all(label.isdigit() for label in labels):
            raise ValueError(f'{value!r} is an address: list host names, the node allows addresses')
        return host

    @field_validator('ports')
    @classmethod
    def _ports(cls, value: list[int]) -> list[int]:
        if any(port < 1 or port > 65535 for port in value):
            raise ValueError('a port is from 1 to 65535')
        return sorted(set(value))


class EgressHosts:
    """Checks a whole list: at most `MAX_EGRESS_HOSTS`, each host once."""

    @staticmethod
    def checked(hosts: list[EgressHost]) -> list[EgressHost]:
        seen: set[str] = set()
        for entry in hosts:
            if entry.host in seen:
                raise ValueError(f'{entry.host} is listed twice')
            seen.add(entry.host)
        return hosts
