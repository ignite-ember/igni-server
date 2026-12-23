"""Stored secrets can be wrapped by the customer's key service (envelope encryption).

Each secret gets its own AES-256-GCM data key; the key service wraps it.
Run against stand-ins that speak each provider's real wire format
(`tests/kms_fakes.py`): Vault/OpenBao Transit, AWS KMS, Cloud KMS and Key
Vault. Nothing here reaches a real key service.
"""

from __future__ import annotations

import asyncio

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.db.redis.sealed import seal, unseal
from app.security.startup_checks import SettingsChecks
from app.services.readiness import ReadinessProbe
from app.services.secrets import (
    decrypt_secret,
    encrypt_secret,
    forget_data_keys,
    is_on_current_key,
    SecretCipherUnavailable,
    SecretDecryptError,
)
from app.services.secrets.kms import factory
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.schemas import Envelope
from tests.kms_fakes import FakeKeyServer, FAKES, transit

FERNET_KEY = Fernet.generate_key().decode()


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    """A Fernet key, no key service, and no data key remembered, before and after each test."""
    monkeypatch.setattr(settings, 'secret_encryption_key', FERNET_KEY)
    monkeypatch.setattr(settings, 'secret_encryption_keys_previous', '')
    monkeypatch.setattr(settings, 'secret_kms_provider', '')
    monkeypatch.setenv('VAULT_TOKEN', 'vault-test-token')
    factory.use(None)
    forget_data_keys()
    yield
    factory.use(None)
    forget_data_keys()


@pytest.fixture(params=sorted(FAKES))
def kms(request, monkeypatch):
    """Each key service in turn, configured as the deployment's."""
    server = FakeKeyServer()
    service = FAKES[request.param](server)
    monkeypatch.setattr(settings, 'secret_kms_provider', request.param)
    factory.use(service)
    server.provider = request.param  # type: ignore[attr-defined]
    return server


class TestASecretIsSealedUnderTheKeyService:
    def test_a_new_secret_is_an_envelope_that_reads_back(self, kms):
        stored = encrypt_secret('ghp_secret_token')
        assert Envelope.is_envelope(stored)
        assert 'ghp_secret_token' not in stored
        envelope = Envelope.parse(stored)
        assert envelope.provider.value == kms.provider
        forget_data_keys()
        assert decrypt_secret(stored) == 'ghp_secret_token'

    def test_every_secret_has_its_own_data_key(self, kms):
        one, two = Envelope.parse(encrypt_secret('same')), Envelope.parse(encrypt_secret('same'))
        assert one.wrapped_key != two.wrapped_key
        assert one.ciphertext != two.ciphertext

    def test_a_read_unwraps_once_then_uses_the_data_key_from_memory(self, kms):
        stored = encrypt_secret('value')
        forget_data_keys()
        kms.calls.clear()
        for _ in range(3):
            assert decrypt_secret(stored) == 'value'
        assert len(kms.calls) == 1

    def test_a_cached_data_key_still_reads_while_the_service_is_down(self, kms):
        stored = encrypt_secret('value')
        kms.down = True
        assert decrypt_secret(stored) == 'value'

    def test_without_the_service_and_without_the_key_in_memory_it_fails_closed(self, kms):
        stored = encrypt_secret('value')
        forget_data_keys()
        kms.down = True
        with pytest.raises(KmsUnavailable) as caught:
            decrypt_secret(stored)
        assert 'value' not in str(caught.value)
        assert isinstance(caught.value, SecretCipherUnavailable)

    def test_a_write_fails_closed_while_the_service_is_down(self, kms):
        kms.down = True
        with pytest.raises(KmsUnavailable):
            encrypt_secret('value')

    def test_a_changed_ciphertext_is_refused(self, kms):
        envelope = Envelope.parse(encrypt_secret('value'))
        tampered = envelope.model_copy(update={'ciphertext': envelope.ciphertext[:-4] + 'AAAA'})
        with pytest.raises(SecretDecryptError):
            decrypt_secret(tampered.stored())

    def test_a_ciphertext_moved_to_another_key_is_refused(self, kms):
        envelope = Envelope.parse(encrypt_secret('value'))
        moved = envelope.model_copy(update={'key_id': envelope.key_id + '-other'})
        with pytest.raises((SecretCipherUnavailable, SecretDecryptError)):
            decrypt_secret(moved.stored())

    def test_a_damaged_envelope_is_a_decrypt_error_not_a_crash(self, kms):
        with pytest.raises(SecretDecryptError):
            decrypt_secret('igni-kms1.not-json')


class TestFernetValuesKeepWorking:
    def test_a_value_stored_before_the_key_service_still_reads(self, monkeypatch):
        before = encrypt_secret('old-value')
        assert not Envelope.is_envelope(before)
        server = FakeKeyServer()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(server))
        assert decrypt_secret(before) == 'old-value'
        assert server.calls == []

    def test_without_a_key_service_secrets_stay_fernet(self):
        stored = encrypt_secret('value')
        assert Fernet(FERNET_KEY.encode()).decrypt(stored.encode()) == b'value'

    def test_an_envelope_without_a_configured_service_names_the_service_it_needs(self, kms, monkeypatch):
        stored = encrypt_secret('value')
        forget_data_keys()
        monkeypatch.setattr(settings, 'secret_kms_provider', '')
        factory.use(None)
        with pytest.raises(KmsUnavailable, match=kms.provider):
            decrypt_secret(stored)

    def test_redis_values_never_wait_on_the_key_service(self, kms):
        kms.down = True
        sealed = seal('sign-in-code')
        assert not Envelope.is_envelope(sealed)
        assert unseal(sealed) == 'sign-in-code'
        assert kms.calls == []


class TestWhatTheMovePassCountsAsCurrent:
    def test_fernet_is_current_only_without_a_key_service(self, monkeypatch):
        stored = encrypt_secret('value')
        assert is_on_current_key(stored)
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(FakeKeyServer()))
        assert not is_on_current_key(stored)

    def test_an_envelope_is_current_under_its_own_key_and_not_after_the_key_changes(self, monkeypatch):
        server = FakeKeyServer()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(server, key='first'))
        stored = encrypt_secret('value')
        assert is_on_current_key(stored)
        factory.use(transit(server, key='second'))
        assert not is_on_current_key(stored)
        forget_data_keys()
        assert decrypt_secret(stored) == 'value', 'the old key still opens what it wrapped'

    def test_an_aws_alias_is_resolved_to_the_key_its_wraps_name(self, monkeypatch):
        from tests.kms_fakes import aws_kms

        server = FakeKeyServer()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'aws_kms')
        factory.use(aws_kms(server))
        stored = encrypt_secret('value')
        assert Envelope.parse(stored).key_id.startswith('arn:aws:kms:')
        assert is_on_current_key(stored)

    def test_an_envelope_without_a_key_service_is_not_current(self, kms, monkeypatch):
        stored = encrypt_secret('value')
        monkeypatch.setattr(settings, 'secret_kms_provider', '')
        factory.use(None)
        assert not is_on_current_key(stored)


class TestTheSettings:
    def test_an_unknown_provider_is_refused(self, monkeypatch):
        monkeypatch.setattr(settings, 'secret_kms_provider', 'hsm9000')
        with pytest.raises(KmsUnavailable, match='not one of'):
            encrypt_secret('value')

    @pytest.mark.parametrize(
        'provider',
        ['transit', 'aws_kms', 'gcp_kms', 'azure_key_vault'],
    )
    def test_a_provider_without_its_key_setting_is_a_fatal_startup_finding(self, monkeypatch, provider):
        monkeypatch.setattr(settings, 'secret_kms_provider', provider)
        for name in ('transit_addr', 'transit_key', 'aws_key_id', 'gcp_key', 'azure_key_url'):
            monkeypatch.setattr(settings, f'secret_kms_{name}', '')
        findings = SettingsChecks(settings=settings).assess()
        assert any('SECRET_KMS_PROVIDER' in f for f in findings.fatal)

    def test_no_provider_adds_no_finding(self):
        findings = SettingsChecks(settings=settings).assess()
        assert not any('SECRET_KMS' in f for f in findings.all())


class TestReadiness:
    def test_the_key_service_is_not_reported_when_none_is_configured(self, monkeypatch):
        monkeypatch.setattr('app.services.readiness._kms_answer', None)
        report = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        assert 'kms' not in report

    def test_a_working_service_is_ok_and_asked_at_most_once_a_minute(self, kms, monkeypatch):
        monkeypatch.setattr('app.services.readiness._kms_answer', None)
        first = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        calls = len(kms.calls)
        second = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        assert first['kms'] == second['kms'] == 'ok'
        assert len(kms.calls) == calls

    def test_a_service_that_is_down_drains_the_instance(self, kms, monkeypatch):
        monkeypatch.setattr('app.services.readiness._kms_answer', None)
        kms.down = True
        report = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        assert report['kms'].startswith('unavailable')


async def _only_kms(probe_class, monkeypatch) -> dict[str, str]:
    """The probe's report with Postgres and Redis answered as up."""
    from app.services.readiness import DependencyCheck, DependencyState

    async def up(self):
        return DependencyCheck(state=DependencyState.OK)

    monkeypatch.setattr(probe_class, 'postgres', up)
    monkeypatch.setattr(probe_class, 'redis', up)
    monkeypatch.setattr('app.services.readiness.set_dependency', lambda *a: None)
    report = await probe_class(db=object()).run()
    return report.checks


class TestMovingStoredSecretsUnderTheKeyService:
    """`tools/rotate_secret_key.py` moves Fernet rows under the key service, against real databases."""

    @pytest.fixture
    def under_fernet(self, monkeypatch):
        """The rotation tests' rows (shared plane and two organisations), all Fernet, then a key service set."""
        import uuid

        from tests.test_encryption_key_rotation import _store_node_key, _store_pickup, _store_signing_key, KEY_A

        monkeypatch.setattr(settings, 'secret_encryption_key', KEY_A)

        async def store() -> None:
            first, second = str(uuid.uuid4()), str(uuid.uuid4())
            _store_signing_key('kid-1')
            await _store_node_key(first, 'gpu-1')
            await _store_pickup(first, 'app-1')
            await _store_pickup(first, 'app-2')
            await _store_pickup(second, 'app-3')

        return store

    async def test_a_dry_run_counts_every_fernet_row_and_writes_nothing(self, under_fernet, monkeypatch):
        from tests.test_encryption_key_rotation import _stored_ciphertexts
        from tools.rotate_secret_key import rotate

        await under_fernet()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(FakeKeyServer()))
        before = _stored_ciphertexts()
        counts = rotate(apply=False)
        assert counts['rotated'] == 5
        assert _stored_ciphertexts() == before

    async def test_the_pass_moves_every_row_reads_back_and_is_idempotent(self, under_fernet, monkeypatch):
        from tests.test_encryption_key_rotation import _stored_ciphertexts
        from tools.rotate_secret_key import rotate

        await under_fernet()
        server = FakeKeyServer()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(server))
        counts = rotate(apply=True)
        assert counts['rotated'] == 5 and counts['unreadable'] == 0
        stored = _stored_ciphertexts()
        assert all(Envelope.is_envelope(v) for v in stored)
        forget_data_keys()
        assert sorted(decrypt_secret(v) for v in stored) == ['igvm1.credential'] * 3 + ['node-proxy-key', 'private-pem']
        again = rotate(apply=True)
        assert again['already_current'] == 5 and again['rotated'] == 0
        assert _stored_ciphertexts() == stored

    async def test_a_pass_cut_short_finishes_on_the_next_run_and_loses_nothing(self, under_fernet, monkeypatch):
        from tests.test_encryption_key_rotation import _Killed, _stored_ciphertexts
        import tools.rotate_secret_key as tool

        await under_fernet()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(FakeKeyServer()))
        real = tool.encrypt_secret
        calls = {'n': 0}

        def dies_on_the_third(plaintext: str) -> str:
            calls['n'] += 1
            if calls['n'] == 3:
                raise _Killed
            return real(plaintext)

        monkeypatch.setattr(tool, 'encrypt_secret', dies_on_the_third)
        with pytest.raises(_Killed):
            tool.rotate(apply=True)
        stored = _stored_ciphertexts()
        assert sum(Envelope.is_envelope(v) for v in stored) == 2
        assert all(decrypt_secret(v) for v in stored), 'every row still reads mid-move'

        monkeypatch.setattr(tool, 'encrypt_secret', real)
        counts = tool.rotate(apply=True)
        assert counts['rotated'] == 3 and counts['already_current'] == 2
        assert all(Envelope.is_envelope(v) for v in _stored_ciphertexts())

    async def test_rows_wrapped_while_the_service_is_down_are_left_as_they_were(self, under_fernet, monkeypatch):
        from tests.test_encryption_key_rotation import _stored_ciphertexts
        from tools.rotate_secret_key import rotate

        await under_fernet()
        server = FakeKeyServer()
        monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
        factory.use(transit(server))
        before = _stored_ciphertexts()
        server.down = True
        with pytest.raises(KmsUnavailable):
            rotate(apply=True)
        assert _stored_ciphertexts() == before
