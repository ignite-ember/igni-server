"""What a secret's name and value may be."""

from __future__ import annotations

import re

from app.services.cloud.secret_errors import SecretNameRefused, SecretNameReserved, SecretValueRefused

_NAME = re.compile(r'[A-Z_][A-Z0-9_]{0,127}')

#: Names the VM's own shell depends on.
_RESERVED = frozenset({'PATH', 'HOME', 'USER', 'SHELL', 'PWD', 'TERM', 'LANG'})

#: Prefixes of igni's own variables and of the dynamic linker's.
_RESERVED_PREFIXES = ('IGNI_', 'LD_', 'DYLD_')

#: The most a value may hold, in UTF-8 bytes.
MAX_VALUE_BYTES = 32 * 1024


class SecretRules:
    """Refuses a name an environment variable cannot have or the VM keeps for itself, and an empty or huge value."""

    @staticmethod
    def name(name: str) -> str:
        if not _NAME.fullmatch(name):
            raise SecretNameRefused()
        if name in _RESERVED or name.startswith(_RESERVED_PREFIXES):
            raise SecretNameReserved(name)
        return name

    @staticmethod
    def value(value: str) -> str:
        if not value:
            raise SecretValueRefused('A secret needs a value')
        if len(value.encode()) > MAX_VALUE_BYTES:
            raise SecretValueRefused('A secret value may be at most 32 KiB')
        if '\x00' in value:
            raise SecretValueRefused('A secret value cannot hold a NUL character: an environment variable cannot')
        return value
