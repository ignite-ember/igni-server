"""Symmetric encryption for provider secrets held at rest.

A self-hosted deployment holds credentials that must not survive a
database snapshot or a stray log dump in usable form: the private half of
its own token-signing key (`signing_keys`), and in each organisation's own
database the keys and credentials of its model connections
(`inference_nodes`), its named secrets, and each app's first VM credential
until the node agent picks it up (`vm_credentials`). The git-provider secrets this once covered
moved to CodeIndex with the providers.

Every column holding a ciphertext is marked ``info={'encrypted': True}``
on its model and listed in ``tools/rotate_secret_key.py``; tests keep the
two, and every caller of :func:`encrypt_secret_async`, in step.

The same cipher seals the few secrets the server keeps in Redis for
minutes — pending sign-in codes, handoff tokens, OIDC state, registered
nodes' API keys — through ``app/db/redis/sealed.py`` (F151). They expire
within their TTL, so the rotation tool does not walk Redis.

So they are Fernet-encrypted with ``settings.secret_encryption_key``,
which the customer supplies and we never generate. One key for the
deployment rather than one per provider: the threat is the same in every
case, and a second key would be a second thing to rotate, back up and
lose.

Mint one with::

    python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

## Under the customer's key service

With ``SECRET_KMS_PROVIDER`` set, :func:`encrypt_secret` seals each secret
under its own AES-256-GCM data key and has the key service wrap that key
(``app/services/secrets/kms/``); the stored text starts ``igni-kms1.``.
:func:`decrypt_secret` reads both forms, so rows written before the key
service was set keep working until ``tools/rotate_secret_key.py --apply``
moves them. Redis values stay on this key alone (:func:`encrypt_local`):
a sign-in must not wait on the key service.

:func:`encrypt_secret` and :func:`decrypt_secret` block while the key
service answers: they are for tools. The server uses their async forms in
``app/services/secrets/off_loop.py``.

## Rotation

Two settings, because one list would be ambiguous about which end is
current:

* ``SECRET_ENCRYPTION_KEY`` — the key every new write uses.
* ``SECRET_ENCRYPTION_KEYS_PREVIOUS`` — comma-separated keys that are
  accepted for *decryption only*.

Backed by ``MultiFernet``, which decrypts with any key it holds and
encrypts with the first. So a rotation is:

1. mint a new key;
2. move the current value into ``SECRET_ENCRYPTION_KEYS_PREVIOUS`` and
   put the new one in ``SECRET_ENCRYPTION_KEY``;
3. restart — everything still decrypts, new writes use the new key;
4. run ``python tools/rotate_secret_key.py --apply`` to re-encrypt the
   stored rows;
5. remove ``SECRET_ENCRYPTION_KEYS_PREVIOUS`` and restart again.

Step 5 is the one people skip, and skipping it means the old key is still
a working key for this deployment — which is most of what rotating was
for. The startup checks say so on every boot while it is set.

**Lazy migration is deliberately not offered.** `MultiFernet` makes it
easy: decrypt on read, re-encrypt on write, done. But these rows are
written when an administrator registers an App or pastes a token, which
may be never again — so "lazily" means "possibly not at all", and the old
key stays load-bearing indefinitely with nothing saying so. An explicit
pass that reports what it changed is the honest version.
"""

from __future__ import annotations

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.config import settings
from app.services.secrets.cipher_errors import SecretCipherUnavailable, SecretDecryptError
from app.services.secrets.kms.envelope_cipher import EnvelopeCipher
from app.services.secrets.kms.factory import key_service
from app.services.secrets.kms.schemas import Envelope


def previous_keys() -> list[str]:
    """The decrypt-only keys, in the order given.

    Comma-separated rather than a JSON list: this value is typed into an
    env file or a Kubernetes Secret by a person mid-rotation, and
    `a,b` is harder to get wrong than `["a","b"]`. Blanks and stray
    whitespace are dropped, because a trailing comma is the obvious
    typo and refusing to start over it would be theatre.
    """
    raw = settings.secret_encryption_keys_previous or ''
    return [key.strip() for key in raw.split(',') if key.strip()]


def _build(key: str) -> Fernet:
    try:
        return Fernet(key.encode() if isinstance(key, str) else key)
    except (ValueError, TypeError) as exc:
        raise SecretCipherUnavailable(f'not a valid Fernet key: {exc}') from exc


def primary_cipher() -> Fernet:
    """The key new writes use, on its own.

    Used by the rotation tool to ask "is this row already on the current
    key", which `_cipher()` cannot answer because it accepts the old
    ones too.
    """
    key = settings.secret_encryption_key
    if not key:
        raise SecretCipherUnavailable(
            'secret_encryption_key is not configured; set it before storing any provider credential'
        )
    return _build(key)


def _cipher() -> MultiFernet:
    """Every key this deployment accepts, current first.

    `MultiFernet` encrypts with the first and decrypts with any, which is
    the whole mechanism: during a rotation both keys work, and after the
    re-encrypt pass the old one can be removed.
    """
    keys = [primary_cipher()]

    for index, previous in enumerate(previous_keys()):
        try:
            keys.append(_build(previous))
        except SecretCipherUnavailable as exc:
            # Named by position, because the value is a comma-separated
            # list and "one of your old keys is malformed" is not
            # actionable.
            raise SecretCipherUnavailable(
                f'secret_encryption_keys_previous entry {index + 1} is not a valid Fernet key: {exc}'
            ) from exc

    return MultiFernet(keys)


def encrypt_local(plaintext: str) -> str:
    """Encrypt under SECRET_ENCRYPTION_KEY alone, never the key service.

    For what lives minutes in Redis (``app/db/redis/sealed.py``): a sign-in
    must not wait on, or fail with, a call to the customer's key service.
    """
    if not plaintext:
        raise ValueError('cannot encrypt an empty secret')
    return _cipher().encrypt(plaintext.encode()).decode()


def decrypt_local(ciphertext: str) -> str:
    """Decrypt a value :func:`encrypt_local` sealed."""
    try:
        return _cipher().decrypt(ciphertext.encode()).decode()
    except InvalidToken as exc:
        raise SecretDecryptError(
            'failed to decrypt a stored secret with any configured key — if you rotated '
            'SECRET_ENCRYPTION_KEY, put the old value in SECRET_ENCRYPTION_KEYS_PREVIOUS '
            'and run `python tools/rotate_secret_key.py --apply`'
        ) from exc


def encrypt_secret(plaintext: str) -> str:
    """Encrypt a credential for at-rest storage.

    Under the key service when SECRET_KMS_PROVIDER is set (an envelope,
    ``igni-kms1.…``), under SECRET_ENCRYPTION_KEY otherwise. Always text, so
    the result drops into a ``Text`` column without further encoding.
    """
    if not plaintext:
        raise ValueError('cannot encrypt an empty secret')
    service = key_service()
    if service is None:
        return encrypt_local(plaintext)
    return _ENVELOPES.seal(service, plaintext)


def decrypt_secret(ciphertext: str) -> str:
    """Decrypt a stored ciphertext back to the raw credential, whichever way it was sealed."""
    if Envelope.is_envelope(ciphertext):
        return _ENVELOPES.open(key_service(), ciphertext)
    return decrypt_local(ciphertext)


def decrypt_from_memory(ciphertext: str) -> str | None:
    """The secret when no call to the key service is needed to read it, else ``None``."""
    if Envelope.is_envelope(ciphertext):
        return _ENVELOPES.open_cached(ciphertext)
    return decrypt_local(ciphertext)


def is_on_local_key(ciphertext: str) -> bool:
    """Whether a stored value is sealed under SECRET_ENCRYPTION_KEY itself, not a previous key or an envelope."""
    if Envelope.is_envelope(ciphertext):
        return False
    try:
        primary_cipher().decrypt(ciphertext.encode())
        return True
    except InvalidToken:
        return False


def is_on_current_key(ciphertext: str) -> bool:
    """Whether a stored value is sealed the way a new write would seal it now."""
    service = key_service()
    if service is None:
        return is_on_local_key(ciphertext)
    if not Envelope.is_envelope(ciphertext):
        return False
    envelope = Envelope.parse(ciphertext)
    return envelope.provider is service.provider and service.is_current(envelope.key_id)


def forget_data_keys() -> None:
    """Drop every data key this process holds in memory."""
    _ENVELOPES.forget()


#: The process's envelope cipher, holding its cache of unwrapped data keys.
_ENVELOPES = EnvelopeCipher()
