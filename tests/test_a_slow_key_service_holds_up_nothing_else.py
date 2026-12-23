"""The customer's key service is asked off the event loop, within one deadline, and outside any transaction.

One API process serves every sign-in and chat on one event loop: a key
service that takes seconds may slow the request that needs it, and nothing
else. Run against the stand-ins in `tests/kms_fakes.py`, which block their
thread the way a real client does.
"""

from __future__ import annotations

import asyncio
import time
import uuid

from cryptography.fernet import Fernet
from fastapi import HTTPException
import pytest

from app.config import settings
from app.db.sql.inference_nodes import InferenceNodeDB
from app.db.sql.schemas.inference_node import NodeChanges
from app.db.sql.signing_keys import SigningKeyDB
from app.security.producer import APP, PERSON, ProducerRef
from app.services.ai.backend import InferenceBackend
from app.services.cloud.vm_credentials import VmCredentials
from app.services.secrets import (
    decrypt_secret_async,
    decrypt_secrets_async,
    encrypt_secret,
    encrypt_secret_async,
    forget_data_keys,
)
from app.services.secrets.kms import factory
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.off_loop import DEADLINE_CALLS, MAX_CALLS
from tests.kms_fakes import FakeKeyServer, transit
from tests.test_encryption_key_rotation import _query, _shared_url

pytestmark = pytest.mark.anyio


@pytest.fixture
def kms(monkeypatch):
    """A Transit stand-in as the deployment's key service, and no data key remembered."""
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())
    monkeypatch.setattr(settings, 'secret_encryption_keys_previous', '')
    monkeypatch.setattr(settings, 'secret_kms_provider', 'transit')
    monkeypatch.setenv('VAULT_TOKEN', 'vault-test-token')
    server = FakeKeyServer()
    factory.use(transit(server))
    forget_data_keys()
    yield server
    factory.use(None)
    forget_data_keys()


async def _longest_stall(work) -> float:
    """The longest the event loop went without running another coroutine while *work* ran."""
    longest = 0.0
    task = asyncio.ensure_future(work)
    last = time.monotonic()
    while not task.done():
        await asyncio.sleep(0.01)
        now = time.monotonic()
        longest, last = max(longest, now - last), now
    await task
    return longest


class TestTheEventLoopKeepsRunning:
    async def test_while_a_secret_is_sealed(self, kms):
        kms.delay = 0.6
        assert await _longest_stall(encrypt_secret_async('value')) < 0.3
        assert kms.calls

    async def test_while_a_secret_is_read(self, kms):
        stored = encrypt_secret('value')
        forget_data_keys()
        kms.delay = 0.6
        assert await _longest_stall(decrypt_secret_async(stored)) < 0.3


class TestManySecretsAreReadWithinOneBound:
    async def test_side_by_side_in_order_and_never_more_than_the_limit_at_once(self, kms):
        stored = [encrypt_secret(f'value-{n}') for n in range(MAX_CALLS * 2)]
        forget_data_keys()
        kms.calls.clear()
        kms.delay = 0.1
        kms.most_at_once = 0

        started = time.monotonic()
        values = await decrypt_secrets_async(stored)
        took = time.monotonic() - started

        assert values == [f'value-{n}' for n in range(MAX_CALLS * 2)]
        assert len(kms.calls) == len(stored)
        assert 1 < kms.most_at_once <= MAX_CALLS
        assert took < 0.1 * len(stored) / 2, 'one call after another'

    async def test_the_whole_set_shares_one_deadline(self, kms, monkeypatch):
        """More secrets than fit in the deadline: refused when it passes, not after every call."""
        stored = [encrypt_secret(f'value-{n}') for n in range(MAX_CALLS * 8)]
        forget_data_keys()
        monkeypatch.setattr(settings, 'secret_kms_timeout_seconds', 0.1)
        kms.calls.clear()
        kms.delay = 0.25

        started = time.monotonic()
        with pytest.raises(KmsUnavailable, match='did not answer within'):
            await decrypt_secrets_async(stored)

        assert time.monotonic() - started < 0.1 * DEADLINE_CALLS + 0.4
        await asyncio.sleep(0.4)
        assert len(kms.calls) <= MAX_CALLS * 3, 'the calls not yet made are dropped'

    async def test_the_same_ciphertext_is_asked_for_once(self, kms):
        stored = encrypt_secret('value')
        forget_data_keys()
        kms.calls.clear()
        assert await decrypt_secrets_async([stored, stored, stored]) == ['value'] * 3
        assert len(kms.calls) == 1

    async def test_what_is_in_memory_needs_no_call(self, kms):
        stored = encrypt_secret('value')
        kms.calls.clear()
        kms.down = True
        assert await decrypt_secret_async(stored) == 'value'
        assert kms.calls == []

    async def test_an_outage_is_reported_not_swallowed(self, kms):
        stored = [encrypt_secret('one'), encrypt_secret('two')]
        forget_data_keys()
        kms.down = True
        with pytest.raises(KmsUnavailable):
            await decrypt_secrets_async(stored)


class TestNoTransactionWaitsOnTheKeyService:
    @pytest.fixture
    def held_open(self, kms):
        """The transactions left open while the key service was being asked, by what they last ran."""

        def idle() -> dict[int, str]:
            rows = _query(_shared_url(), "SELECT pid, query FROM pg_stat_activity WHERE state = 'idle in transaction'")
            return {row.pid: str(row.query) for row in rows}

        # The suite itself holds one for the whole session: its lock on the test database.
        before = idle()
        seen: list[str] = []

        def look() -> None:
            seen.extend(query for pid, query in idle().items() if pid not in before)

        kms.during_a_call = look
        return seen

    async def test_the_first_signing_key(self, kms, held_open):
        _query(_shared_url(), 'DELETE FROM signing_keys RETURNING kid')
        await SigningKeyDB().ensure()
        assert kms.calls and held_open == []

    async def test_a_model_connection(self, kms, held_open):
        org_id = str(uuid.uuid4())
        backend = InferenceBackend(id='gpu', base_url='http://gpu:8000/v1', models=['m'], api_key='node-key')
        await InferenceNodeDB().create(org_id, backend, created_by_user_id='u')
        assert kms.calls and held_open == []

    async def test_a_changed_model_connection(self, kms, held_open):
        org_id = str(uuid.uuid4())
        backend = InferenceBackend(id='gpu', base_url='http://gpu:8000/v1', models=['m'], api_key='node-key')
        await InferenceNodeDB().create(org_id, backend, created_by_user_id='u')
        kms.calls.clear()
        forget_data_keys()
        await InferenceNodeDB().update(org_id, 'gpu', NodeChanges(api_key='new-key'))
        assert kms.calls and held_open == []

    async def test_a_vm_credential_and_its_pickup(self, kms, held_open):
        org_id, app = str(uuid.uuid4()), ProducerRef(kind=APP, id='app-1')
        await VmCredentials().issue(org_id, app, by_kind=PERSON, by_id='u', for_pickup=True)
        forget_data_keys()
        kms.calls.clear()
        await VmCredentials().pick_up(org_id, app, by_client_id='node')
        assert kms.calls and held_open == []


class TestAnOutageDoesNotUseUpAVmsOnlyPickup:
    async def test_the_credential_still_waits_and_is_handed_over_once(self, kms):
        org_id, app = str(uuid.uuid4()), ProducerRef(kind=APP, id='app-1')
        issued = await VmCredentials().issue(org_id, app, by_kind=PERSON, by_id='u', for_pickup=True)
        forget_data_keys()
        kms.down = True
        with pytest.raises(KmsUnavailable):
            await VmCredentials().pick_up(org_id, app, by_client_id='node')

        kms.down = False
        picked = await VmCredentials().pick_up(org_id, app, by_client_id='node')
        assert picked.vm_credential == issued.vm_credential
        with pytest.raises(HTTPException) as gone:
            await VmCredentials().pick_up(org_id, app, by_client_id='node')
        assert gone.value.status_code == 404

    async def test_two_pickups_at_once_hand_it_over_once(self, kms):
        org_id, app = str(uuid.uuid4()), ProducerRef(kind=APP, id='app-1')
        await VmCredentials().issue(org_id, app, by_kind=PERSON, by_id='u', for_pickup=True)
        forget_data_keys()
        kms.delay = 0.1
        answers = await asyncio.gather(
            *(VmCredentials().pick_up(org_id, app, by_client_id=f'node-{n}') for n in range(4)),
            return_exceptions=True,
        )
        assert sum(not isinstance(answer, BaseException) for answer in answers) == 1
        assert sum(isinstance(answer, HTTPException) for answer in answers) == 3
