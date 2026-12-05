"""An app sets named secrets for each of its spaces, with its own token.

Only the app itself, only for a space it declared; names go out, values
only come in. Each set and removal is audited by name, and deleting the
space or the app deletes the space's secrets.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import select

from app.config import settings
from app.db.sql.models.named_secret import NamedSecret
from app.db.sql.tenancy import TenantSessions
from app.services.secrets import decrypt_secret
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

VALUE = 'sk-customer-key-never-shown'


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


async def stored(org_id: str) -> list[NamedSecret]:
    async with TenantSessions().session_scope(org_id) as session:
        return list((await session.execute(select(NamedSecret).order_by(NamedSecret.scope_id))).scalars().all())


class Tutor:
    """An app with spaces for its customers."""

    def __init__(self, client, acme: CloudOrg) -> None:
        self.client = client
        self.acme = acme
        self.app_id = ''
        self.app: dict[str, str] = {}

    async def open(self) -> Tutor:
        app = await self.acme.app('Tutor')
        self.app_id = app.client_id
        self.app = await self.acme.app_token(app)
        return self

    async def space(self, external_id: str) -> str:
        response = await self.client.put(f'/apps/{self.app_id}/spaces/{external_id}', headers=self.app)
        assert response.status_code in (200, 201), response.text
        return str(response.json()['space_id'])

    def path(self, external_id: str, name: str = '') -> str:
        base = f'/apps/{self.app_id}/spaces/{external_id}/secrets'
        return f'{base}/{name}' if name else base


@pytest.fixture
async def tutor(client) -> Tutor:
    return await Tutor(client, await CloudOrg(client).create()).open()


class TestTheAppManagesThem:
    async def test_set_replaced_listed_and_removed(self, client, tutor):
        await tutor.space('cust-1')

        created = await client.put(tutor.path('cust-1', 'OPENAI_KEY'), json={'value': VALUE}, headers=tutor.app)
        replaced = await client.put(tutor.path('cust-1', 'OPENAI_KEY'), json={'value': 'two'}, headers=tutor.app)
        listed = await client.get(tutor.path('cust-1'), headers=tutor.app)
        removed = await client.delete(tutor.path('cust-1', 'OPENAI_KEY'), headers=tutor.app)
        after = await client.get(tutor.path('cust-1'), headers=tutor.app)

        assert (created.status_code, replaced.status_code, removed.status_code) == (201, 200, 204)
        record = created.json()
        assert record == {'name': 'OPENAI_KEY', 'updated_at': record['updated_at'], 'updated_by': None}
        assert listed.json() == {'secrets': [replaced.json()]}
        assert after.json() == {'secrets': []}
        for answer in (created, replaced, listed):
            assert VALUE not in answer.text and 'two' not in answer.text

    async def test_stored_encrypted_against_the_space(self, client, tutor):
        space_id = await tutor.space('cust-1')

        await client.put(tutor.path('cust-1', 'OPENAI_KEY'), json={'value': VALUE}, headers=tutor.app)

        [row] = await stored(tutor.acme.org_id)
        assert (row.scope, row.scope_id, row.updated_by) == ('space', space_id, None)
        assert row.value != VALUE and decrypt_secret(row.value) == VALUE

    async def test_each_space_has_its_own(self, client, tutor):
        await tutor.space('cust-1')
        await tutor.space('cust-2')

        await client.put(tutor.path('cust-1', 'KEY'), json={'value': 'v'}, headers=tutor.app)

        assert (await client.get(tutor.path('cust-2'), headers=tutor.app)).json() == {'secrets': []}
        assert (await client.delete(tutor.path('cust-2', 'KEY'), headers=tutor.app)).status_code == 404

    async def test_the_rules_apply(self, client, tutor):
        await tutor.space('cust-1')

        bad = await client.put(tutor.path('cust-1', 'bad-name'), json={'value': 'v'}, headers=tutor.app)
        reserved = await client.put(tutor.path('cust-1', 'IGNI_TOKEN'), json={'value': 'v'}, headers=tutor.app)
        empty = await client.put(tutor.path('cust-1', 'KEY'), json={'value': ''}, headers=tutor.app)

        assert (bad.status_code, reserved.status_code, empty.status_code) == (422, 422, 422)
        assert reserved.json()['detail'] == 'IGNI_TOKEN is reserved for the VM itself and cannot be a secret'
        assert await stored(tutor.acme.org_id) == []


class TestOnlyTheAppItself:
    async def test_another_app_a_person_and_an_admin_are_refused(self, client, tutor):
        await tutor.space('cust-1')
        other = await tutor.acme.app_token(await tutor.acme.app('Other'))
        _, person = await tutor.acme.person('ada@acme.com')

        for headers in (other, person, tutor.acme.admin):
            assert (await client.get(tutor.path('cust-1'), headers=headers)).status_code == 403
            put = await client.put(tutor.path('cust-1', 'KEY'), json={'value': 'v'}, headers=headers)
            assert put.status_code == 403
            assert (await client.delete(tutor.path('cust-1', 'KEY'), headers=headers)).status_code == 403
        assert await stored(tutor.acme.org_id) == []

    async def test_the_gateway_and_nobody_are_refused(self, client, tutor):
        await tutor.space('cust-1')

        assert (await client.get(tutor.path('cust-1'), headers=await platform(client))).status_code == 401
        assert (await client.get(tutor.path('cust-1'))).status_code == 401

    async def test_a_space_that_was_never_declared_is_a_404(self, client, tutor):
        for response in (
            await client.get(tutor.path('nobody'), headers=tutor.app),
            await client.put(tutor.path('nobody', 'KEY'), json={'value': 'v'}, headers=tutor.app),
            await client.delete(tutor.path('nobody', 'KEY'), headers=tutor.app),
        ):
            assert (response.status_code, response.json()) == (404, {'detail': 'No such space'})
        assert await stored(tutor.acme.org_id) == []


class TestTheAuditTrail:
    async def test_setting_and_removing_are_recorded_by_name(self, client, tutor):
        space_id = await tutor.space('cust-1')

        await client.put(tutor.path('cust-1', 'KEY'), json={'value': VALUE}, headers=tutor.app)
        await client.delete(tutor.path('cust-1', 'KEY'), headers=tutor.app)

        rows = [r for r in audit_rows(actor_user_id=f'app:{tutor.app_id}') if '/secrets/' in r['route']]
        assert [(r['method'], r['target_type'], r['target_id'], r['detail']) for r in reversed(rows)] == [
            ('PUT', 'space', space_id, {'scope': 'space', 'scope_id': space_id, 'name': 'KEY', 'created': True}),
            ('DELETE', 'space', space_id, {'scope': 'space', 'scope_id': space_id, 'name': 'KEY'}),
        ]
        assert not any(VALUE in str(value) for row in audit_rows() for value in row.values())


class TestDeletingTheSpaceOrTheApp:
    async def test_deleting_the_space_deletes_its_secrets(self, client, tutor):
        kept = await tutor.space('cust-1')
        await tutor.space('cust-2')
        for external_id in ('cust-1', 'cust-2'):
            await client.put(tutor.path(external_id, 'KEY'), json={'value': 'v'}, headers=tutor.app)

        deleted = await client.delete(f'/apps/{tutor.app_id}/spaces/cust-2', headers=tutor.app)

        assert deleted.status_code == 204
        assert [(r.scope, r.scope_id) for r in await stored(tutor.acme.org_id)] == [('space', kept)]

    async def test_a_space_declared_again_starts_without_any(self, client, tutor):
        await tutor.space('cust-1')
        await client.put(tutor.path('cust-1', 'KEY'), json={'value': 'v'}, headers=tutor.app)
        await client.delete(f'/apps/{tutor.app_id}/spaces/cust-1', headers=tutor.app)

        await tutor.space('cust-1')

        assert (await client.get(tutor.path('cust-1'), headers=tutor.app)).json() == {'secrets': []}

    async def test_deleting_the_app_deletes_its_and_its_spaces_secrets(self, client, tutor):
        other = await tutor.acme.app('Other')
        await tutor.space('cust-1')
        await client.put(tutor.path('cust-1', 'KEY'), json={'value': 'v'}, headers=tutor.app)
        for app_id in (tutor.app_id, other.client_id):
            await client.put(f'/portal/apps/{app_id}/secrets/KEY', json={'value': 'v'}, headers=tutor.acme.admin)

        deleted = await client.delete(f'/portal/apps/{tutor.app_id}', headers=tutor.acme.admin)

        assert deleted.status_code == 204
        assert [(r.scope, r.scope_id) for r in await stored(tutor.acme.org_id)] == [('app', other.client_id)]
