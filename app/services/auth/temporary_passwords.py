"""The one-time passwords an admin hands to a person who must replace them at first sign-in."""

from __future__ import annotations

import secrets

#: Long enough that guessing one is out of reach for its short life.
LENGTH = 20

#: Characters that read unambiguously when an admin passes one on by hand.
_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
_LOWER = 'abcdefghijkmnopqrstuvwxyz'
_DIGITS = '23456789'
_SYMBOLS = '!#%+-=?@'


class TemporaryPasswords:
    """Draws temporary passwords from `secrets`, meeting the same rules a chosen password must."""

    def __init__(self, *, length: int = LENGTH) -> None:
        self._length = length

    def issue(self) -> str:
        """A fresh password with at least one character from each class the strength rules ask for."""
        classes = (_UPPER, _LOWER, _DIGITS, _SYMBOLS)
        alphabet = ''.join(classes)
        chars = [secrets.choice(group) for group in classes]
        chars += [secrets.choice(alphabet) for _ in range(self._length - len(chars))]
        secrets.SystemRandom().shuffle(chars)
        return ''.join(chars)
