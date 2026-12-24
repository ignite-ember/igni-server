"""What every key service does for the envelope: wrap and unwrap a data key."""

from __future__ import annotations

from abc import ABC, abstractmethod

from app.services.secrets.kms.enums import KmsProvider


class WrappedKey:
    """A data key as the key service wrapped it, and the key that did it."""

    __slots__ = ('key_id', 'wrapped')

    def __init__(self, *, key_id: str, wrapped: bytes) -> None:
        self.key_id = key_id
        self.wrapped = wrapped


class KeyService(ABC):
    """One key service, configured by the deployment's settings."""

    provider: KmsProvider

    @abstractmethod
    def wrap(self, data_key: bytes) -> WrappedKey:
        """Wrap a data key under the configured key."""

    @abstractmethod
    def unwrap(self, *, key_id: str, wrapped: bytes) -> bytes:
        """Unwrap a data key under the key that wrapped it."""

    @abstractmethod
    def is_current(self, key_id: str) -> bool:
        """Whether a data key wrapped under ``key_id`` is under the configured key."""

    @abstractmethod
    def describe(self) -> str:
        """Which key this is, for an operator; never a credential."""
