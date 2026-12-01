"""What an organisation admin's own connection may not do: spend the install's identity, or reach the server itself.

A super admin's connection may use the server's cloud identity and any
address — the install is theirs. An organisation admin brings their own
keys: a method that signs as the server (its managed identity, a role or
service account it may assume) would spend the install's cloud access on
one organisation's behalf, and an address on the server's own loopback or
the cloud's metadata service would have the proxy fetch what only the
server should see.

Names are resolved when the connection is saved, for at most two seconds.
A name that does not resolve yet is allowed — a GPU node is often added before its DNS — so
this narrows the reach rather than closing it against a name re-pointed
later.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
import ipaddress
import socket
from urllib.parse import urlsplit

from app.services.ai.backend import InferenceBackend
from app.services.ai.fleet_schemas import OrgConnectionRefused

#: How long saving a connection waits on DNS; a name that does not answer in time is treated as unresolved.
_RESOLVE_TIMEOUT_SECONDS = 2.0

#: Resolves a host name to its addresses.
Resolver = Callable[[str], Awaitable[list[str]]]


class OrgConnectionRules:
    """Refuses what an organisation admin's connection may not be."""

    def __init__(self, *, resolve: Resolver | None = None) -> None:
        self._resolve = resolve or self._resolve_now

    def refuse_server_identity(self, backend: InferenceBackend) -> None:
        """Refuse a method that signs as the server rather than with the organisation's own credentials."""
        if backend.auth is not None and backend.auth.uses_server_identity:
            raise OrgConnectionRefused(
                f"Connection {backend.id!r}: {backend.auth.label} is the install's, not this organisation's. "
                'Use a key or credential of your own.'
            )

    async def refuse_internal_address(self, base_url: str) -> None:
        """Refuse an address on the server's own loopback, link-local or metadata range."""
        host = (urlsplit(base_url).hostname or '').rstrip('.').lower()
        if not host or host == 'localhost' or host.endswith('.localhost'):
            raise OrgConnectionRefused(f'{base_url} is the server itself, which an organisation cannot connect to')
        addresses = [host] if self._is_address(host) else await self._resolve(host)
        if any(self._is_internal(address) for address in addresses):
            raise OrgConnectionRefused(
                f'{base_url} is the server itself or its cloud metadata service, which an organisation cannot '
                'connect to'
            )

    @staticmethod
    async def _resolve_now(host: str) -> list[str]:
        """Every address *host* resolves to now; none when it does not resolve."""
        lookup = asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
        try:
            infos = await asyncio.wait_for(lookup, _RESOLVE_TIMEOUT_SECONDS)
        except (OSError, UnicodeError, TimeoutError):
            return []
        return [str(info[4][0]) for info in infos]

    @staticmethod
    def _is_address(host: str) -> bool:
        try:
            ipaddress.ip_address(host)
        except ValueError:
            return False
        return True

    @staticmethod
    def _is_internal(address: str) -> bool:
        try:
            ip = ipaddress.ip_address(address.split('%', 1)[0])
        except ValueError:
            return False
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        return ip.is_loopback or ip.is_link_local or ip.is_unspecified or ip.is_multicast
