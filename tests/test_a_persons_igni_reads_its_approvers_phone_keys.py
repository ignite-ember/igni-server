"""A person's own igni reads the phone keys it checks decisions against: their own and their approvers' (SRV-2, SRV-14).

`GET /v1/directory/people/{user_id}/device-keys` answers a person's session, on their desktop or their cloud VM,
for two people only: the person, and the approvers their group names (`docs/group-approvals.md`). igni-core checks a
decision signed on a phone against these before it runs the call (CORE-11). Anyone else is answered exactly as
somebody who is not a member, so the route tells a person nothing about who is in the organisation. Registered
services read anyone's, as before (`test_a_service_reads_a_persons_phone_keys`).
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import update

from app.config import settings
from app.db.sql.devices import DevicesDB
from app.db.sql.models.org_membership import OrgMembership
from app.services.auth.jwt_service import JWTService
from tests.cloud_world import CloudOrg, shared_plane
from tests.conftest import auth_header
from tests.registered_service import RegisteredService
from tests.test_a_service_reads_a_persons_phone_keys import _kid, _phone

pytestmark = pytest.mark.anyio

NOT_A_MEMBER = (404, {'detail': 'Not a member of this organisation'})


@pytest.fixture(autouse=True)
def _encryption_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


class World:
    """Acme: Ada asks, in Legal, whose approver is Bob; Cy is in Legal too, and decides nothing; Dee approves for
    Sales. Gus is in Globex."""

    def __init__(self, client) -> None:
        self.client = client

    async def build(self) -> World:
        self.acme = await CloudOrg(self.client).create()
        self.legal = await self.acme.group('Legal')
        self.sales = await self.acme.group('Sales')
        self.ada, self.ada_session = await self.acme.person('ada@acme.com', self.legal)
        self.bob, self.bob_session = await self.acme.person('bob@acme.com')
        self.cy, _ = await self.acme.person('cy@acme.com', self.legal)
        self.dee, _ = await self.acme.person('dee@acme.com')
        await self.approvers(self.legal, [self.bob])
        await self.approvers(self.sales, [self.dee])
        self.globex = await CloudOrg(self.client, slug='globex').create()
        self.gus, _ = await self.globex.person('gus@globex.com')
        return self

    async def approvers(self, group_id: str, approvers: list[str]) -> None:
        response = await self.client.put(
            f'/portal/groups/{group_id}/approvals',
            json={'tiers': [], 'require_signed_from_tier': 2, 'docchain_project': 'p-1', 'approvers': approvers},
            headers=self.acme.admin,
        )
        assert response.status_code == 200, response.text

    def vm_session(self, user_id: str) -> dict[str, str]:
        """The session a person's cloud VM buys with its credential (it carries `inc`)."""
        return auth_header(JWTService().create_token(user_id, org_id=self.acme.org_id, incarnation='membership-1'))

    async def keys(self, user_id: str, headers: dict[str, str]):
        return await self.client.get(f'/directory/people/{user_id}/device-keys', headers=headers)


@pytest.fixture
async def world(client) -> World:
    return await World(client).build()


def _kids(response) -> set[str]:
    assert response.status_code == 200, response.text
    return {key['kid'] for key in response.json()['keys']}


class TestWhatAPersonsIgniReads:
    async def test_its_own_keys(self, world):
        _, phone = await _phone(world.acme.org_id, world.ada)

        response = await world.keys(world.ada, world.ada_session)

        assert _kids(response) == {_kid(jwk) for jwk in phone.jwks().values()}
        assert response.headers['cache-control'] == 'private, max-age=30'

    async def test_its_own_keys_from_its_cloud_vm(self, world):
        _, phone = await _phone(world.acme.org_id, world.ada)

        response = await world.keys(world.ada, world.vm_session(world.ada))

        assert _kids(response) == {_kid(jwk) for jwk in phone.jwks().values()}

    async def test_a_named_approvers_keys(self, world):
        _, phone = await _phone(world.acme.org_id, world.bob)

        for session in (world.ada_session, world.vm_session(world.ada)):
            assert _kids(await world.keys(world.bob, session)) == {_kid(jwk) for jwk in phone.jwks().values()}

    async def test_with_nobody_named_only_its_own(self, world):
        await world.approvers(world.legal, [])
        await _phone(world.acme.org_id, world.bob)
        _, mine = await _phone(world.acme.org_id, world.ada)

        assert (await world.keys(world.ada, world.ada_session)).status_code == 200
        response = await world.keys(world.bob, world.ada_session)
        assert (response.status_code, response.json()) == NOT_A_MEMBER

    async def test_an_approvers_revoked_phone_drops_out(self, world):
        lost, _ = await _phone(world.acme.org_id, world.bob, name='Lost iPhone')
        kept, _ = await _phone(world.acme.org_id, world.bob, name='iPad')
        await DevicesDB().revoke(
            world.acme.org_id, user_id=world.bob, device_id=lost, by=world.bob, at=datetime.now(timezone.utc)
        )

        listed = (await world.keys(world.bob, world.ada_session)).json()['keys']

        assert {key['device_id'] for key in listed} == {kept}


class TestNobodyElse:
    async def _as_nobody(self, world, user_id: str, session: dict[str, str] | None = None) -> None:
        """Answered exactly as a made-up id is: the same status, body and headers that matter."""
        session = session or world.ada_session
        nobody = await world.keys(str(uuid.uuid4()), session)
        response = await world.keys(user_id, session)
        assert (response.status_code, response.json()) == NOT_A_MEMBER
        assert (nobody.status_code, nobody.json()) == NOT_A_MEMBER
        assert response.headers.get('cache-control') == nobody.headers.get('cache-control')

    async def test_another_member_of_its_group(self, world):
        await _phone(world.acme.org_id, world.cy)

        await self._as_nobody(world, world.cy)

    async def test_another_groups_approver(self, world):
        await _phone(world.acme.org_id, world.dee)

        await self._as_nobody(world, world.dee)

    async def test_the_admin(self, world):
        await self._as_nobody(world, world.acme.admin_id)

    async def test_another_organisations_person(self, world):
        await _phone(world.globex.org_id, world.gus)

        await self._as_nobody(world, world.gus)

    async def test_the_person_whose_approver_it_is(self, world):
        """Bob decides Ada's asks; Ada decides none of Bob's."""
        await _phone(world.acme.org_id, world.ada)

        await self._as_nobody(world, world.ada, world.bob_session)

    async def test_an_approver_once_removed(self, world):
        await _phone(world.acme.org_id, world.bob)
        assert (await world.keys(world.bob, world.ada_session)).status_code == 200

        await world.approvers(world.legal, [world.cy])

        await self._as_nobody(world, world.bob)
        assert (await world.keys(world.cy, world.ada_session)).status_code == 200

    async def test_an_approver_who_left(self, world):
        await _phone(world.acme.org_id, world.bob)
        async with shared_plane() as db:
            await db.execute(
                update(OrgMembership)
                .where(OrgMembership.org_id == world.acme.org_id, OrgMembership.user_id == world.bob)
                .values(status='deactivated')
            )
            await db.commit()

        await self._as_nobody(world, world.bob)

    async def test_an_apps_token(self, world):
        app = await world.acme.app()
        headers = await world.acme.app_token(app)

        response = await world.keys(world.ada, headers)

        assert response.status_code == 401

    async def test_no_token(self, world):
        assert (await world.client.get(f'/directory/people/{world.ada}/device-keys')).status_code == 401


class TestServicesAsBefore:
    async def test_a_service_reads_anyone_in_its_organisation(self, world):
        service = RegisteredService()
        await service.approve(in_orgs=(world.acme.org_id,))
        token = await world.client.post(
            '/oauth/token', data=service.authenticated('client_credentials', organisation=world.acme.org_id)
        )
        assert token.status_code == 200, token.text
        headers = auth_header(token.json()['access_token'])
        _, phone = await _phone(world.acme.org_id, world.cy)

        response = await world.keys(world.cy, headers)

        assert _kids(response) == {_kid(jwk) for jwk in phone.jwks().values()}
        assert response.headers['cache-control'] == 'private, max-age=30'
