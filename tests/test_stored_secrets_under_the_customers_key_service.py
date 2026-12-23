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

    @pytest.mark.parametrize('wrapped_key', ['A', '_____w'])
    def test_a_wrapped_key_that_is_not_one_is_a_decrypt_error_not_a_crash(self, kms, wrapped_key):
        """Neither base64 nor, for Transit, text: a crash here would end a whole rotation pass."""
        envelope = Envelope.parse(encrypt_secret('value')).model_copy(update={'wrapped_key': wrapped_key})
        with pytest.raises(SecretDecryptError):
            decrypt_secret(envelope.stored())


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
    @pytest.fixture(autouse=True)
    def never_asked(self, monkeypatch):
        monkeypatch.setattr('app.services.readiness._kms_answer', None)

    def test_the_key_service_is_not_reported_when_none_is_configured(self, monkeypatch):
        report = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        assert 'kms' not in report

    def test_a_working_service_is_ok_and_asked_at_most_once_a_minute(self, kms, monkeypatch):
        first = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        calls = len(kms.calls)
        second = asyncio.run(_only_kms(ReadinessProbe, monkeypatch))
        assert first['kms'] == second['kms'] == 'ok'
        assert len(kms.calls) == calls

    def test_a_service_that_is_down_is_reported_and_drains_nothing(self, kms, monkeypatch):
        """Every replica shares it: draining for it would take them all out, sign-ins and chats included."""
        kms.down = True
        report, gauge = asyncio.run(_report(ReadinessProbe, monkeypatch))
        assert report.checks['kms'].startswith('unavailable')
        assert report.ready
        assert gauge['kms'] is False

    def test_one_that_hangs_is_reported_before_the_probe_gives_up(self, kms, monkeypatch):
        monkeypatch.setattr('app.services.readiness.READY_KMS_TIMEOUT', 0.2)
        kms.delay = 1.5

        async def timed() -> tuple[float, bool, str]:
            started = asyncio.get_running_loop().time()
            report, _ = await _report(ReadinessProbe, monkeypatch)
            return asyncio.get_running_loop().time() - started, report.ready, report.checks['kms']

        took, ready, answer = asyncio.run(timed())
        assert took < 1.0
        assert ready and answer == 'unavailable: TimeoutError'

    def test_a_store_that_is_down_still_drains(self, kms, monkeypatch):
        report, _ = asyncio.run(_report(ReadinessProbe, monkeypatch, redis_is_up=False))
        assert report.checks['kms'] == 'ok'
        assert not report.ready


async def _only_kms(probe_class, monkeypatch) -> dict[str, str]:
    """The probe's published checks with Postgres and Redis answered as up."""
    report, _ = await _report(probe_class, monkeypatch)
    return report.checks


async def _report(probe_class, monkeypatch, *, redis_is_up: bool = True):
    """The probe's report, and what it put in the gauge, with Postgres and Redis answered for."""
    from app.services.readiness import DependencyCheck, DependencyState

    async def up(self):
        return DependencyCheck(state=DependencyState.OK)

    async def down(self):
        return DependencyCheck(state=DependencyState.UNAVAILABLE)

    gauge: dict[str, bool] = {}
    monkeypatch.setattr(probe_class, 'postgres', up)
    monkeypatch.setattr(probe_class, 'redis', up if redis_is_up else down)
    monkeypatch.setattr('app.services.readiness.set_dependency', lambda name, is_up: gauge.update({name: is_up}))
    return await probe_class(db=object()).run(), gauge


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

    async def test_an_outage_while_reading_wrapped_rows_stops_the_pass_and_calls_none_unreadable(
        self, kms, under_fernet, monkeypatch, capsys
    ):
        """An operator told their credentials are lost during an outage would replace every one of them."""
        from tests.test_encryption_key_rotation import _stored_ciphertexts

        await under_fernet()
        assert _run(monkeypatch, '--apply') == 0
        before = _stored_ciphertexts()
        forget_data_keys()
        kms.down = True
        capsys.readouterr()

        assert _run(monkeypatch, '--to-local', '--apply') == 3

        said = capsys.readouterr()
        assert 'Stopped' in said.err
        assert 'UNREADABLE' not in said.err and 'decrypt under no configured key' not in said.err
        assert _stored_ciphertexts() == before

    @pytest.mark.parametrize('part', ['ciphertext', 'wrapped_key'])
    async def test_one_damaged_row_is_unreadable_and_the_rest_still_move(
        self, kms, under_fernet, monkeypatch, capsys, part
    ):
        from tests.test_encryption_key_rotation import _query, _shared_url, _stored_ciphertexts

        await under_fernet()
        assert _run(monkeypatch, '--apply') == 0
        damaged = _damaged(_query(_shared_url(), 'SELECT encrypted_private_key AS v FROM signing_keys')[0].v, part)
        _query(_shared_url(), 'UPDATE signing_keys SET encrypted_private_key = :v RETURNING kid', {'v': damaged})
        forget_data_keys()
        capsys.readouterr()

        assert _run(monkeypatch, '--to-local', '--apply') == 1

        said = capsys.readouterr()
        assert said.err.count('UNREADABLE') == 1 and 'signing_keys' in said.err
        assert [v for v in _stored_ciphertexts() if Envelope.is_envelope(v)] == [damaged]


class TestLeavingTheKeyService:
    """`--to-local`, in the order `docs/site-src/server-configuration.md` gives."""

    async def test_from_one_provider_back_and_on_to_another(self, monkeypatch, capsys):
        import uuid

        from tests.test_encryption_key_rotation import _store_node_key, _store_pickup, _stored_ciphertexts

        def configure(provider: str, service) -> None:
            monkeypatch.setattr(settings, 'secret_kms_provider', provider)
            factory.use(service)
            forget_data_keys()

        def opened() -> list[str]:
            forget_data_keys()
            return sorted(decrypt_secret(v) for v in _stored_ciphertexts())

        def envelopes() -> list[str]:
            return [v for v in _stored_ciphertexts() if Envelope.is_envelope(v)]

        org_id = str(uuid.uuid4())
        await _store_node_key(org_id, 'gpu-1', 'one')
        await _store_pickup(org_id, 'app-1', 'two')
        first_server, second_server = FakeKeyServer(), FakeKeyServer()
        first, second = FAKES['transit'](first_server), FAKES['aws_kms'](second_server)

        configure('transit', first)
        assert _run(monkeypatch, '--apply') == 0
        assert len(envelopes()) == 2

        # The first pass, with the server still on the key service: what it saves meanwhile is wrapped again.
        assert _run(monkeypatch, '--to-local', '--apply') == 0
        assert envelopes() == []
        await _store_node_key(org_id, 'gpu-2', 'three')
        assert len(envelopes()) == 1

        # The setting is gone and every replica restarted; one pass still reads through the provider.
        configure('', None)
        await _store_pickup(org_id, 'app-2', 'four')
        assert len(envelopes()) == 1
        configure('transit', first)
        assert _run(monkeypatch, '--to-local', '--apply') == 0
        capsys.readouterr()
        assert _run(monkeypatch, '--to-local') == 0
        said = capsys.readouterr().out
        assert 'to rotate          0' in said and 'unreadable         0' in said

        # Nothing needs the first service any more.
        first_server.down = True
        configure('', None)
        assert envelopes() == []
        assert opened() == ['four', 'one', 'three', 'two']

        configure('aws_kms', second)
        assert _run(monkeypatch, '--apply') == 0
        assert {Envelope.parse(v).provider.value for v in _stored_ciphertexts()} == {'aws_kms'}
        assert opened() == ['four', 'one', 'three', 'two']

    async def test_a_dry_run_writes_nothing(self, kms, monkeypatch):
        import uuid

        from tests.test_encryption_key_rotation import _store_pickup, _stored_ciphertexts

        await _store_pickup(str(uuid.uuid4()), 'app-1')
        before = _stored_ciphertexts()
        assert _run(monkeypatch, '--to-local') == 0
        assert _stored_ciphertexts() == before


def _run(monkeypatch, *args: str) -> int:
    """The tool as an operator runs it; its exit status."""
    from tools.rotate_secret_key import main

    monkeypatch.setattr('sys.argv', ['rotate_secret_key.py', *args])
    return main()


def _damaged(stored: str, part: str) -> str:
    """The same envelope with one byte of its ciphertext or of its wrapped key changed."""
    envelope = Envelope.parse(stored)
    value = getattr(envelope, part)
    at = len(value) - 8
    return envelope.model_copy(
        update={part: value[:at] + ('A' if value[at] != 'A' else 'B') + value[at + 1 :]}
    ).stored()
