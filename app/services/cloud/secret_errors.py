"""Why a named secret cannot be stored, removed or found. `SecretRefusals` decides what HTTP makes of each."""

from __future__ import annotations


class SecretRefused(Exception):
    """The secret operation cannot go ahead; the message is the caller's to read."""


class SecretNameRefused(SecretRefused):
    def __init__(self) -> None:
        super().__init__(
            'A secret name is 1 to 128 capital letters, digits and underscores, and does not start with a digit'
        )


class SecretNameReserved(SecretRefused):
    def __init__(self, name: str) -> None:
        super().__init__(f'{name} is reserved for the VM itself and cannot be a secret')


class SecretValueRefused(SecretRefused):
    """The value is empty or too long; the message says which."""


class SecretNotFound(SecretRefused):
    def __init__(self) -> None:
        super().__init__('No such secret')


class SecretScopeNotFound(SecretRefused):
    """The group, app, VM profile, space or member is not in the organisation; the message says which."""
