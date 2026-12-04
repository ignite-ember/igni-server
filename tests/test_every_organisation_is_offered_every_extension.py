"""Every organisation is offered every extension the server approves, and enables it for itself.

The super admin registers and approves an extension for the server, or
withdraws it; there is no choice of organisations. Each organisation sees it
offered, new until its admins decide, and it acts there only once they enable
it. The decision lives in the organisation's own database. Withdrawing it from
the server stops it everywhere at once; erasure still reaches a service an
organisation once let in.
"""

from __future__ import annotations

from datetime import datetime, timezone

import httpx
import pytest
from sqlalchemy import text

from app.db.sql.group_extensions import GroupExtensionsDB
from app.db.sql.models.organisation_extension_approval import ORG_APPROVED, OrganisationExtensionApproval
from app.db.sql.organisation_extension_approvals import OrganisationExtensionApprovalDB
from app.db.sql.tenancy import TenantSessions
from app.services.identity.organisation_extension_gate import OrganisationExtensionGate
from app.services.identity.service_subjects import ServiceSubjects
from app.services.portal.default_group import DefaultGroup
from tests.cloud_world import shared_plane
from tests.conftest import auth_header, create_org, create_user, make_token
from tests.registered_service import ExtensionBundle, RegisteredService

pytestmark = pytest.mark.anyio

EXTENSION = 'igni.codeindex'


async def _shipped(client, *, extension_id: str = EXTENSION, name: str = 'Codeindex') -> RegisteredService:
    service = RegisteredService(name=name, base_url=f'https://{extension_id}.example.com')
    await service.approve()
    manifest = {'id': extension_id, 'version': '1.0.0', 'name': name, 'permissions': {'service': ['messages']}}
    bundle = ExtensionBundle.of(manifest)
    response = await client.put(
        f'/clients/{service.client_id}/extension',
        content=bundle.archive,
        headers={
            'Content-Type': 'application/gzip',
            'X-Igni-Bundle-Signature': bundle.signed_by(service, extension=extension_id, version='1.0.0'),
        },
    )
    assert response.status_code == 200, response.text
    return service


@pytest.fixture
async def world(db):
    """Acme and Globex, each with its admin, and a super admin in neither."""
    root = await create_user(db, email='root@example.com', is_super_admin=True)
    ada = await create_user(db, email='ada@acme.com')
    gus = await create_user(db, email='gus@globex.com')
    acme = await create_org(db, owner_user_id=str(ada.user_id), slug='acme', display_name='Acme')
    globex = await create_org(db, owner_user_id=str(gus.user_id), slug='globex', display_name='Globex')
    return {
        'acme': str(acme.id),
        'globex': str(globex.id),
        'ada': str(ada.user_id),
        'gus': str(gus.user_id),
        'acme_admin': auth_header(make_token(str(ada.user_id), org_id=str(acme.id))),
        'globex_admin': auth_header(make_token(str(gus.user_id), org_id=str(globex.id))),
        'root': auth_header(make_token(str(root.user_id))),
    }


async def _listing(client, world, org: str) -> dict:
    response = await client.get(f'/portal/orgs/{world[org]}/extensions', headers=world[f'{org}_admin'])
    assert response.status_code == 200, response.text
    return response.json()


async def _decide(client, world, org: str, service: RegisteredService, decision: str) -> httpx.Response:
    return await client.post(
        f'/portal/orgs/{world[org]}/extensions/{service.client_id}/{decision}', headers=world[f'{org}_admin']
    )


async def _service_token(client, service: RegisteredService, org_id: str) -> httpx.Response:
    return await client.post('/oauth/token', data=service.authenticated('client_credentials', organisation=org_id))


async def _rows_in(org_id: str) -> list[tuple[str, str]]:
    async with TenantSessions().session_scope(org_id) as session:
        result = await session.execute(text('SELECT client_id, state FROM organisation_extension_approvals'))
        return [(str(client_id), str(state)) for client_id, state in result.all()]


async def _switched_on_in(world, *orgs: str) -> None:
    for org in orgs:
        owner = world['ada'] if org == 'acme' else world['gus']
        group = await DefaultGroup().ensure_for_user(owner, world[org])
        await GroupExtensionsDB().enable(world[org], str(group.id), EXTENSION, owner)


async def _served(client, service: RegisteredService) -> list[str]:
    follower = await client.post('/oauth/token', data=service.authenticated('client_credentials', scope='revocations'))
    served = await client.get('/organisations/served', headers=auth_header(follower.json()['access_token']))
    return [entry['org_id'] for entry in served.json()['organisations']]


class TestEveryOrganisationIsOffered:
    async def test_an_approved_extension_is_offered_to_every_organisation_new_and_not_enabled(self, client, world):
        service = await _shipped(client)
        waiting = RegisteredService(name='Waiting', base_url='https://waiting.example.com')
        await waiting.approve(state='pending')

        for org in ('acme', 'globex'):
            listing = await _listing(client, world, org)
            assert [(e['client_id'], e['approved'], e['new']) for e in listing['extensions']] == [
                (service.client_id, False, True)
            ]
            assert (listing['new'], listing['awaiting']) == (1, 1)

    async def test_an_organisation_created_later_is_offered_it_too(self, client, world, db):
        service = await _shipped(client)
        initech_owner = await create_user(db, email='ian@initech.com')
        initech = await create_org(db, owner_user_id=str(initech_owner.user_id), slug='initech')
        headers = auth_header(make_token(str(initech_owner.user_id), org_id=str(initech.id)))

        listing = (await client.get(f'/portal/orgs/{initech.id}/extensions', headers=headers)).json()

        assert [(e['client_id'], e['new']) for e in listing['extensions']] == [(service.client_id, True)]
        assert await _rows_in(str(initech.id)) == []

    async def test_nothing_acts_anywhere_until_an_organisation_enables_it(self, client, world):
        service = await _shipped(client)

        for org in ('acme', 'globex'):
            refused = await _service_token(client, service, world[org])
            assert (refused.status_code, refused.json()['error']) == (400, 'invalid_target')
            assert not await OrganisationExtensionGate().allows(world[org], service.client_id)

    async def test_the_super_admin_chooses_no_organisations(self, client, world):
        service = await _shipped(client)

        listed = (await client.get('/portal/clients', headers=world['root'])).json()
        detail = (await client.get(f'/portal/clients/{service.client_id}', headers=world['root'])).json()
        put = await client.put(
            f'/portal/clients/{service.client_id}/availability',
            json={'available_to': 'chosen', 'org_ids': [world['acme']]},
            headers=world['root'],
        )

        assert 'available_to' not in listed[0] and 'available_org_ids' not in detail
        assert detail['enabled_in'] == []
        assert put.status_code in (404, 405)


class TestEnablingIsPerOrganisation:
    async def test_enabling_in_one_organisation_leaves_the_other_untouched(self, client, world):
        service = await _shipped(client)

        enabled = await _decide(client, world, 'acme', service, 'approve')

        assert enabled.status_code == 200, enabled.text
        assert (enabled.json()['approved'], enabled.json()['new']) == (True, False)
        assert (await _service_token(client, service, world['acme'])).status_code == 200
        assert (await _service_token(client, service, world['globex'])).status_code == 400
        globex = await _listing(client, world, 'globex')
        assert (globex['extensions'][0]['approved'], globex['extensions'][0]['new']) == (False, True)

    async def test_the_decision_lives_in_the_organisations_own_database(self, client, world):
        service = await _shipped(client)

        await _decide(client, world, 'acme', service, 'approve')

        assert await _rows_in(world['acme']) == [(service.client_id, ORG_APPROVED)]
        assert await _rows_in(world['globex']) == []
        async with shared_plane() as db:
            shared = (await db.execute(text("SELECT to_regclass('organisation_extension_approvals')"))).scalar()
        assert shared is None, 'the shared plane keeps no organisation decisions'

    async def test_revoking_ends_new_and_access(self, client, world):
        service = await _shipped(client)
        await _decide(client, world, 'acme', service, 'approve')

        revoked = await _decide(client, world, 'acme', service, 'revoke')

        assert (revoked.json()['approved'], revoked.json()['new']) == (False, False)
        assert (await _service_token(client, service, world['acme'])).status_code == 400

    async def test_the_super_admin_sees_where_it_is_enabled(self, client, world):
        service = await _shipped(client)
        await _decide(client, world, 'globex', service, 'approve')
        await _decide(client, world, 'acme', service, 'approve')

        detail = (await client.get(f'/portal/clients/{service.client_id}', headers=world['root'])).json()
        listed = (await client.get('/portal/clients', headers=world['root'])).json()

        assert [(org['display_name'], org['org_id']) for org in detail['enabled_in']] == [
            ('Acme', world['acme']),
            ('Globex', world['globex']),
        ]
        assert listed[0]['approved_organisations'] == 2

    async def test_its_extension_is_listed_only_where_enabled(self, client, world):
        service = await _shipped(client)
        await _switched_on_in(world, 'acme', 'globex')
        await _decide(client, world, 'acme', service, 'approve')

        acme = (await client.get('/extensions', headers=world['acme_admin'])).json()
        globex = (await client.get('/extensions', headers=world['globex_admin'])).json()

        assert [e['extension_id'] for e in acme['extensions']] == [EXTENSION]
        assert globex['extensions'] == []


class TestWithdrawingItFromTheServer:
    async def test_stops_it_everywhere_and_keeps_each_approval_dormant(self, client, world):
        service = await _shipped(client)
        await _switched_on_in(world, 'acme', 'globex')
        await service.approve_in(world['acme'], world['globex'])
        assert sorted(await _served(client, service)) == sorted([world['acme'], world['globex']])

        withdrawn = await client.post(f'/portal/clients/{service.client_id}/revoke', headers=world['root'])

        assert withdrawn.status_code == 200, withdrawn.text
        for org in ('acme', 'globex'):
            assert (await _service_token(client, service, world[org])).status_code == 401
            assert (await _listing(client, world, org))['extensions'] == []
            assert (await client.get('/extensions', headers=world[f'{org}_admin'])).json()['extensions'] == []
            assert await OrganisationExtensionGate().org_ids(service.client_id) == set()
        assert await _rows_in(world['acme']) == [(service.client_id, ORG_APPROVED)]

        await client.post(f'/portal/clients/{service.client_id}/approve', headers=world['root'])

        assert (await _service_token(client, service, world['acme'])).status_code == 200

    async def test_an_organisation_can_still_revoke_it_and_it_stays_revoked(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        await client.post(f'/portal/clients/{service.client_id}/revoke', headers=world['root'])

        revoked = await _decide(client, world, 'acme', service, 'revoke')
        await client.post(f'/portal/clients/{service.client_id}/approve', headers=world['root'])

        assert revoked.status_code == 200, revoked.text
        assert (await _service_token(client, service, world['acme'])).status_code == 400

    async def test_an_organisation_cannot_enable_a_withdrawn_one(self, client, world):
        service = await _shipped(client)
        await client.post(f'/portal/clients/{service.client_id}/revoke', headers=world['root'])

        assert (await _decide(client, world, 'acme', service, 'approve')).status_code == 404
        assert await _rows_in(world['acme']) == []


class TestTheServedListReadsEveryOrganisationsDatabase:
    async def test_it_names_each_organisation_that_enabled_it_and_follows_a_revocation_at_once(self, client, world):
        service = await _shipped(client)
        await _switched_on_in(world, 'acme', 'globex')
        await _decide(client, world, 'acme', service, 'approve')
        await _decide(client, world, 'globex', service, 'approve')
        assert sorted(await _served(client, service)) == sorted([world['acme'], world['globex']])

        await _decide(client, world, 'globex', service, 'revoke')

        assert await _served(client, service) == [world['acme']]

    async def test_another_workers_decision_is_seen_within_the_sweeps_lifetime(self, client, world):
        service = await _shipped(client)
        now = [1000.0]
        OrganisationExtensionApprovalDB.forget()
        approvals = OrganisationExtensionApprovalDB(ttl=30, timer=lambda: now[0])
        assert await approvals.approving_org_ids(service.client_id) == set()
        async with TenantSessions().session_scope(world['acme']) as session:
            session.add(
                OrganisationExtensionApproval(
                    client_id=service.client_id, state=ORG_APPROVED, decided_at=datetime.now(timezone.utc)
                )
            )

        assert await approvals.approving_org_ids(service.client_id) == set(), 'held for the sweep lifetime'
        now[0] += 31
        assert await approvals.approving_org_ids(service.client_id) == {world['acme']}
        assert await OrganisationExtensionGate().allows(world['acme'], service.client_id), 'the gate never waits'


class TestWhatAServiceOnceHeld:
    async def test_erasure_and_export_still_reach_a_service_the_organisation_once_enabled(
        self, client, world, monkeypatch
    ):
        calls: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            return httpx.Response(204) if request.method == 'DELETE' else httpx.Response(200, json={'sections': []})

        monkeypatch.setattr(
            ServiceSubjects, '_client', lambda self: httpx.AsyncClient(transport=httpx.MockTransport(handler))
        )
        once = await _shipped(client)
        await _shipped(client, extension_id='igni.never', name='Never')
        await service_enabled_then_revoked(client, world, once)

        erased = await ServiceSubjects().erase(world['gus'], org_id=world['globex'])
        exported = await ServiceSubjects().export(world['gus'], org_id=world['globex'])

        assert erased == ['Codeindex']
        assert sorted(exported.sections) == ['Codeindex']

    async def test_a_deleted_account_leaves_its_decisions_and_takes_its_name(self, client, world):
        service = await _shipped(client)
        await OrganisationExtensionApprovalDB().approve(world['acme'], service.client_id, by_user_id=world['ada'])

        await OrganisationExtensionApprovalDB().forget_decider(world['acme'], user_id=world['ada'])

        [row] = await OrganisationExtensionApprovalDB().of(world['acme'])
        assert (row.state, row.decided_by_user_id) == (ORG_APPROVED, None)


async def service_enabled_then_revoked(client, world, service: RegisteredService) -> None:
    """Globex enables the service, then revokes it."""
    assert (await _decide(client, world, 'globex', service, 'approve')).status_code == 200
    assert (await _decide(client, world, 'globex', service, 'revoke')).status_code == 200
