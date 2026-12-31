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


class SecretConflict(SecretRefused):
    """The secret cannot be stored beside what the level, or one above it, already has."""


class SecretTakenByNormal(SecretConflict):
    def __init__(self, name: str) -> None:
        super().__init__(f'{name} is a normal secret here: remove it before adding a sealed one')


class SealedStaysSealed(SecretConflict):
    def __init__(self, name: str) -> None:
        super().__init__(f'{name} is sealed and stays sealed: remove it and enter the value again to change that')


#: How a refusal names the level that decided it.
_LEVELS = {'organisation': 'the organisation', 'profile': 'the VM profile', 'group': 'the group'}


class SecretLocked(SecretConflict):
    def __init__(self, name: str, level: str) -> None:
        super().__init__(f'{name} is locked by {_LEVELS[level]} and cannot be set here')


class SealedOnly(SecretConflict):
    def __init__(self, level: str) -> None:
        super().__init__(f'New secrets must be sealed: {_LEVELS[level]} takes no others')


class SecretServiceRefused(SecretRefused):
    def __init__(self, client_id: str) -> None:
        super().__init__(f'{client_id} is not a service this organisation approves')


class SecretSettingsRefused(SecretRefused):
    def __init__(self) -> None:
        super().__init__('Only a sealed secret names the services and addresses it may be used with')


class SecretScopeNotFound(SecretRefused):
    """The group, app, VM profile, space or member is not in the organisation; the message says which."""
