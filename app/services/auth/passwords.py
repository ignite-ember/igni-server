"""Hashing and checking the passwords people sign in with."""

from __future__ import annotations

import bcrypt

#: A bcrypt hash of a throwaway value, at the cost ``bcrypt.gensalt()`` uses.
#: Compared against when there is no real hash to check, so that a failed
#: sign-in costs the same whether or not the account exists. A constant
#: rather than one built on first use: nothing about it needs to be secret
#: or fresh, and startup should not pay bcrypt's deliberate slowness.
TIMING_HASH = b'$2b$12$oEyIQ/xZusRkisayFSzu5.CTJkxe5E0V2oQ3BVRQy03rspU9Vqd8C'

#: The most bytes bcrypt will hash; anything longer raises ``ValueError``.
MAX_PASSWORD_BYTES = 72

#: What a person is told when their password is over the limit.
PASSWORD_TOO_LONG = 'Password is too long: use at most 72 characters (fewer with accented letters or emoji).'


class Passwords:
    """The one place a user's password meets bcrypt."""

    @staticmethod
    def too_long(password: str) -> bool:
        """Whether bcrypt would refuse *password* for its length."""
        return len(password.encode()) > MAX_PASSWORD_BYTES

    def hash(self, password: str) -> str:
        """The bcrypt hash of *password*; refuses one bcrypt would not take."""
        if self.too_long(password):
            raise ValueError(PASSWORD_TOO_LONG)
        return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

    def verify(self, password: str, hashed: str) -> bool:
        """True only if *password* matches a usable bcrypt *hashed*.

        ``bcrypt.checkpw`` raises ``ValueError: Invalid salt`` when the
        stored value is not a bcrypt hash, and ``''`` is exactly what
        ``UserDB.ensure_exists`` stores — so every account created through
        OIDC, OAuth or an OTP sign-up that never set a password had this
        raise straight out of the endpoint as a 500. It raises the same
        way for a password over the limit.

        An account with no password cannot be signed into with a password.
        That is a failed verification, not an error, so it returns False.
        Same shape as the super-admin hash fix (F23), where a value that
        was not a bcrypt hash produced a blind 500.
        """
        try:
            return bcrypt.checkpw(password.encode(), hashed.encode())
        except ValueError:
            return False

    def absorb_timing(self, password: str) -> None:
        """Spend the same bcrypt time a real comparison would.

        Without this the status code stops being an oracle but the clock
        does not: a missing account short-circuits before bcrypt and
        answers in ~1 ms, while a wrong password pays the full cost. One
        comparison against a throwaway hash keeps both paths level. The
        password is cut to what bcrypt takes, so this spends the time
        rather than raising.
        """
        bcrypt.checkpw(password.encode()[:MAX_PASSWORD_BYTES], TIMING_HASH)
