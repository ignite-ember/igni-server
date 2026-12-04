"""The failure of a provider check a caller acts on: an address where nothing answered."""

from __future__ import annotations


class ProviderUnreachable(Exception):
    """Nothing answered at the provider's address: a wrong address, DNS, a refused connection, TLS, or a timeout."""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail
