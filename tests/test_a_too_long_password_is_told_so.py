"""A password bcrypt will not hash is refused with a sentence, on every route that takes one.

bcrypt refuses anything over 72 bytes. Before this, sign-up, reset and
change answered 500, sign-in answered 401 (500 for an address nobody
has), and the break-glass key 500: the person was told nothing.
"""

from __future__ import annotations

import pathlib
import re
from types import SimpleNamespace

import bcrypt
from fastapi import HTTPException
import pytest

from app.config import settings
from app.security.deployment_admin import require_deployment_admin
from app.services.auth.otp_service import OTPService
from app.services.auth.passwords import MAX_PASSWORD_BYTES, PASSWORD_TOO_LONG, Passwords
from tests.conftest import auth_header, create_user_with_password, make_token

_CURRENT = 'Curr3nt-Passw0rd!'
_REFUSED = f'Value error, {PASSWORD_TOO_LONG}'
_REQUEST = SimpleNamespace(client=SimpleNamespace(host='203.0.113.7'))


def _password_of_bytes(total: int, *, wide: bool = False) -> str:
    """A password keeping the five rules whose UTF-8 encoding is exactly *total* bytes."""
    filler = 'é' if wide else 'x'
    size = 2 if wide else 1
    return 'Aa1!' + filler * ((total - 4) // size) + 'x' * ((total - 4) % size)


_AT_THE_LIMIT = _password_of_bytes(MAX_PASSWORD_BYTES)
_OVER_THE_LIMIT = _password_of_bytes(MAX_PASSWORD_BYTES + 1)


def _assert_refused_for_its_length(response) -> None:
    assert response.status_code == 422, response.text
    [refusal] = response.json()['detail']
    assert refusal['msg'] == _REFUSED


class TestTheLimit:
    def test_it_is_what_bcrypt_takes(self):
        assert MAX_PASSWORD_BYTES == 72
        assert bcrypt.hashpw(b'a' * MAX_PASSWORD_BYTES, bcrypt.gensalt(4))
        with pytest.raises(ValueError):
            bcrypt.hashpw(b'a' * (MAX_PASSWORD_BYTES + 1), bcrypt.gensalt(4))

    @pytest.mark.parametrize(
        ('password', 'too_long'),
        [
            (_AT_THE_LIMIT, False),
            (_OVER_THE_LIMIT, True),
            (_password_of_bytes(72, wide=True), False),
            (_password_of_bytes(73, wide=True), True),
            (_password_of_bytes(1000), True),
        ],
    )
    def test_it_counts_bytes_not_characters(self, password, too_long):
        assert Passwords.too_long(password) is too_long

    def test_the_sentence_says_what_to_do(self):
        assert PASSWORD_TOO_LONG.startswith('Password is too long')
        assert '72' in PASSWORD_TOO_LONG

    def test_hashing_refuses_with_that_sentence(self):
        with pytest.raises(ValueError) as refused:
            Passwords().hash(_OVER_THE_LIMIT)

        assert str(refused.value) == PASSWORD_TOO_LONG

    def test_a_password_at_the_limit_is_still_hashed_and_verified(self):
        hashed = Passwords().hash(_AT_THE_LIMIT)

        assert Passwords().verify(_AT_THE_LIMIT, hashed) is True
        assert Passwords().verify(_OVER_THE_LIMIT, hashed) is False

    def test_absorbing_timing_spends_the_time_instead_of_raising(self, monkeypatch):
        compared: list[bytes] = []
        real = bcrypt.checkpw

        def counting(password: bytes, hashed: bytes) -> bool:
            compared.append(password)
            return real(password, hashed)

        monkeypatch.setattr(bcrypt, 'checkpw', counting)

        Passwords().absorb_timing(_OVER_THE_LIMIT)

        assert len(compared) == 1


class TestTheRoutes:
    @staticmethod
    def _sign_up_body(password: str) -> dict:
        return {
            'first_name': 'Jane',
            'last_name': 'Doe',
            'email': 'jane@test.com',
            'code': '123456',
            'password': password,
        }

    @pytest.fixture
    def code_accepted(self, monkeypatch):
        async def fake_validate(email, code):
            return None

        monkeypatch.setattr(OTPService, 'validate_signup_code', staticmethod(fake_validate))

    async def test_sign_up_refuses_it_and_welcomes_nobody(self, client, code_accepted, email_relay):
        response = await client.post('/sign-up', json=self._sign_up_body(_OVER_THE_LIMIT))

        _assert_refused_for_its_length(response)
        assert email_relay == []

    async def test_sign_up_takes_one_at_the_limit_and_it_signs_in(self, client, code_accepted):
        created = await client.post('/sign-up', json=self._sign_up_body(_AT_THE_LIMIT))
        signed_in = await client.post('/sign-in', json={'email': 'jane@test.com', 'password': _AT_THE_LIMIT})

        assert created.status_code == 201, created.text
        assert signed_in.status_code == 200, signed_in.text

    async def test_reset_refuses_it_and_the_old_password_still_works(self, client, db):
        await create_user_with_password(db, password=_CURRENT, email='reset@test.com')
        await db.commit()
        issued = await OTPService().generate_password_reset_code('reset@test.com')

        response = await client.post(
            '/reset-password',
            json={'email': 'reset@test.com', 'code': issued.code, 'new_password': _OVER_THE_LIMIT},
        )
        old = await client.post('/sign-in', json={'email': 'reset@test.com', 'password': _CURRENT})

        _assert_refused_for_its_length(response)
        assert old.status_code == 200, old.text

    async def test_change_refuses_it_and_the_current_password_still_works(self, client, db):
        await create_user_with_password(db, password=_CURRENT, user_id='long-1', email='long@acme.io')

        response = await client.post(
            '/change-password',
            json={'current_password': _CURRENT, 'new_password': _OVER_THE_LIMIT},
            headers=auth_header(make_token('long-1')),
        )
        still = await client.post('/sign-in', json={'email': 'long@acme.io', 'password': _CURRENT})

        _assert_refused_for_its_length(response)
        assert still.status_code == 200, still.text

    @pytest.mark.parametrize('email', ['known@test.com', 'nobody@test.com'])
    async def test_sign_in_says_so_for_every_address(self, client, db, email):
        await create_user_with_password(db, password=_CURRENT, email='known@test.com')

        response = await client.post('/sign-in', json={'email': email, 'password': _OVER_THE_LIMIT})

        _assert_refused_for_its_length(response)
        assert response.json()['detail'][0]['loc'] == ['body', 'password']

    async def test_the_two_sign_in_answers_are_byte_identical(self, client, db):
        await create_user_with_password(db, password=_CURRENT, email='known@test.com')

        known = await client.post('/sign-in', json={'email': 'known@test.com', 'password': _OVER_THE_LIMIT})
        unknown = await client.post('/sign-in', json={'email': 'nobody@test.com', 'password': _OVER_THE_LIMIT})

        assert known.json() == unknown.json()

    async def test_a_password_of_wide_letters_is_measured_in_bytes(self, client, db):
        at_the_limit = _password_of_bytes(72, wide=True)
        over_the_limit = _password_of_bytes(73, wide=True)
        assert (len(at_the_limit), len(over_the_limit)) == (38, 39)
        await create_user_with_password(db, password=at_the_limit, email='wide@test.com')

        refused = await client.post('/sign-in', json={'email': 'wide@test.com', 'password': over_the_limit})
        accepted = await client.post('/sign-in', json={'email': 'wide@test.com', 'password': at_the_limit})

        _assert_refused_for_its_length(refused)
        assert accepted.status_code == 200, accepted.text


class TestTheBreakGlassKey:
    async def test_a_key_over_the_limit_is_refused_not_an_error(self, monkeypatch):
        key = 'k' * (MAX_PASSWORD_BYTES + 1)
        stored = bcrypt.hashpw(key.encode()[:MAX_PASSWORD_BYTES], bcrypt.gensalt(4)).decode()
        monkeypatch.setattr(settings, 'super_admin_password_hash', stored)

        with pytest.raises(HTTPException) as refused:
            await require_deployment_admin(_REQUEST, x_super_admin_key=key, current_user=None)

        assert refused.value.status_code == 403
        assert refused.value.detail == 'Invalid super-admin key'


class TestOnePlaceMeetsBcrypt:
    def test_no_other_module_hashes_or_compares_with_bcrypt(self):
        root = pathlib.Path(__file__).resolve().parent.parent / 'app'
        # The second only prints the command an operator runs to make a hash.
        allowed = {'services/auth/passwords.py', 'security/secret_checks.py'}

        offenders = [
            str(path.relative_to(root))
            for path in root.rglob('*.py')
            if re.search(r'bcrypt\.(hashpw|checkpw)\(', path.read_text()) and str(path.relative_to(root)) not in allowed
        ]

        assert not offenders, (
            f'bcrypt called outside {sorted(allowed)}: {offenders}. A raw call raises ValueError on a '
            f'password over the limit, which becomes a 500 instead of a refusal.'
        )
