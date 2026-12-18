"""A super admin makes an extension available; each organisation's admin approves it for theirs.

Until an organisation approves it, the extension's service gets no token for
that organisation, its calls naming it are refused, people there get no
token for its URL, and its extension is listed to nobody there. Revoking cuts
it off at once, tokens already issued included. Server revocation still wins
over an organisation's approval.
"""

from __future__ import annotations

import base64
import hashlib
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from app.db.sql.apps import AppExtensionsDB, AppsDB
from app.db.sql.models.org_app import OrgApp
from app.db.sql.organisation_deletion_notices import OrganisationDeletionNoticeDB
from app.db.sql.organisation_extension_approvals import OrganisationExtensionApprovalDB
from app.db.sql.schemas.tenancy import OrganisationDetached
from app.services.identity.organisation_extension_gate import OrganisationExtensionGate
from app.services.identity.service_subjects import ServiceSubjects
from app.services.identity.token_requests import ACCESS_TOKEN_TYPE, TOKEN_EXCHANGE
from tests.conftest import add_member, audit_rows, auth_header, create_org, create_user, make_token
from tests.registered_service import ExtensionBundle, REDIRECT_URI, RegisteredService

pytestmark = pytest.mark.anyio

EXTENSION = 'igni.codeindex'
VERIFIER = 'v' * 64
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b'=').decode()


#: A service's name where capitalising its host would not spell it.
_NAMES = {'docchain': 'DocChain'}


async def _shipped(client, *, state: str = 'approved', extension_id: str = EXTENSION) -> RegisteredService:
    host = extension_id.split('.')[-1]
    service = RegisteredService(name=_NAMES.get(host, host.capitalize()), base_url=f'https://{host}.example.com')
    await service.approve(state=state)
    if state == 'revoked':
        return service
    manifest = {
        'id': extension_id,
        'version': '1.0.0',
        'name': _NAMES.get(host, host.capitalize()),
        'description': 'Indexes code',
        'permissions': {'service': ['messages']},
    }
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
    """Two organisations, each with an admin and a member, and a super admin in neither."""
    root = await create_user(db, email='root@example.com', is_super_admin=True)
    ada = await create_user(db, email='ada@acme.com', full_name='Ada Admin')
    max_ = await create_user(db, email='max@acme.com', full_name='Max Member')
    acme = await create_org(db, owner_user_id=str(ada.user_id), slug='acme', display_name='Acme')
    await add_member(db, str(acme.id), str(max_.user_id))
    gus = await create_user(db, email='gus@globex.com')
    globex = await create_org(db, owner_user_id=str(gus.user_id), slug='globex', display_name='Globex')
    return {
        'acme': str(acme.id),
        'globex': str(globex.id),
        'ada': str(ada.user_id),
        'max': str(max_.user_id),
        'gus': str(gus.user_id),
        'root_id': str(root.user_id),
        'acme_admin': auth_header(make_token(str(ada.user_id), org_id=str(acme.id))),
        'acme_member': auth_header(make_token(str(max_.user_id), org_id=str(acme.id))),
        'globex_admin': auth_header(make_token(str(gus.user_id), org_id=str(globex.id))),
        'root': auth_header(make_token(str(root.user_id))),
    }


async def _decide(client, headers, org_id: str, client_id: str, decision: str) -> httpx.Response:
    return await client.post(f'/portal/orgs/{org_id}/extensions/{client_id}/{decision}', headers=headers)


async def _service_token(client, service: RegisteredService, org_id: str) -> httpx.Response:
    return await client.post('/oauth/token', data=service.authenticated('client_credentials', organisation=org_id))


async def _exchange(client, session: str, audience: str) -> httpx.Response:
    return await client.post(
        '/oauth/token',
        data={
            'grant_type': TOKEN_EXCHANGE,
            'subject_token': session,
            'subject_token_type': ACCESS_TOKEN_TYPE,
            'audience': audience,
        },
    )


class TestTheOrganisationsListing:
    async def test_a_new_organisation_sees_what_is_available_and_has_approved_nothing(self, client, world):
        service = await _shipped(client)

        response = await client.get(f'/portal/orgs/{world["acme"]}/extensions', headers=world['acme_admin'])

        assert response.status_code == 200, response.text
        body = response.json()
        assert body['org_id'] == world['acme']
        assert body['awaiting'] == 1
        [entry] = body['extensions']
        assert entry['client_id'] == service.client_id
        assert entry['name'] == 'Codeindex'
        assert entry['service_url'] == 'https://codeindex.example.com'
        assert entry['extension']['extension_id'] == EXTENSION
        assert entry['service_grants'] == ['messages']
        assert entry['approved'] is False
        assert entry['decided_at'] is None

    async def test_only_services_approved_for_the_server_are_offered(self, client, world):
        await _shipped(client, state='pending', extension_id='igni.waiting')
        await _shipped(client, state='revoked', extension_id='igni.gone')
        platform = RegisteredService(kind='platform', name='Gateway', base_url='https://gateway.example.com')
        await platform.approve()
        app = RegisteredService(kind='app', name='Bot', base_url='https://bot.example.com', org_id=world['acme'])
        await app.approve()
        available = await _shipped(client)

        body = (await client.get(f'/portal/orgs/{world["acme"]}/extensions', headers=world['acme_admin'])).json()

        assert [entry['client_id'] for entry in body['extensions']] == [available.client_id]

    async def test_an_approval_shows_with_its_time(self, client, world):
        service = await _shipped(client)
        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'approve')

        body = (await client.get(f'/portal/orgs/{world["acme"]}/extensions', headers=world['acme_admin'])).json()

        assert body['awaiting'] == 0
        assert body['extensions'][0]['approved'] is True
        assert body['extensions'][0]['decided_at'] is not None


class TestWhoDecides:
    async def test_the_organisations_admin_approves_and_revokes(self, client, world):
        service = await _shipped(client)

        approved = await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'approve')
        assert approved.status_code == 200, approved.text
        assert approved.json()['approved'] is True

        revoked = await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')
        assert revoked.status_code == 200, revoked.text
        assert revoked.json()['approved'] is False

    async def test_another_organisations_admin_cannot_decide_or_look(self, client, world):
        service = await _shipped(client)

        for decision in ('approve', 'revoke'):
            response = await _decide(client, world['globex_admin'], world['acme'], service.client_id, decision)
            assert response.status_code == 403, response.text
        listing = await client.get(f'/portal/orgs/{world["acme"]}/extensions', headers=world['globex_admin'])
        assert listing.status_code == 403
        assert not await OrganisationExtensionGate().allows(world['acme'], service.client_id)

    async def test_a_member_cannot_decide(self, client, world):
        service = await _shipped(client)

        response = await _decide(client, world['acme_member'], world['acme'], service.client_id, 'approve')

        assert response.status_code == 403
        assert not await OrganisationExtensionGate().allows(world['acme'], service.client_id)

    async def test_a_super_admin_decides_for_any_organisation(self, client, world):
        service = await _shipped(client)

        response = await _decide(client, world['root'], world['globex'], service.client_id, 'approve')

        assert response.status_code == 200, response.text
        assert await OrganisationExtensionGate().allows(world['globex'], service.client_id)
        assert not await OrganisationExtensionGate().allows(world['acme'], service.client_id)

    async def test_a_super_admin_disables_it_in_another_organisation_and_is_named_as_the_actor(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])

        response = await _decide(client, world['root'], world['acme'], service.client_id, 'revoke')

        assert response.status_code == 200, response.text
        assert response.json()['approved'] is False
        assert not await OrganisationExtensionGate().allows(world['acme'], service.client_id)
        assert await OrganisationExtensionGate().allows(world['globex'], service.client_id)
        rows = audit_rows(target_type='registered_client', target_id=service.client_id, org_id=world['acme'])
        [row] = [row for row in rows if row['detail']['decision'] == 'revoked']
        assert row['actor_user_id'] == world['root_id']
        assert row['actor_email'] == 'root@example.com'
        assert row['detail']['org_id'] == world['acme']
        assert row['detail']['organisation'] == 'Acme'

    async def test_an_organisations_admin_cannot_disable_it_in_another(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])

        response = await _decide(client, world['globex_admin'], world['acme'], service.client_id, 'revoke')

        assert response.status_code == 403, response.text
        assert await OrganisationExtensionGate().allows(world['acme'], service.client_id)

    @pytest.mark.parametrize('state', ['pending', 'revoked'])
    async def test_only_an_available_service_can_be_approved(self, client, world, state):
        service = await _shipped(client, state=state)

        response = await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'approve')

        assert response.status_code == 404
        assert await OrganisationExtensionApprovalDB().ever_approved_client_ids(world['acme']) == set()

    async def test_an_unknown_service_is_not_found(self, client, world):
        response = await _decide(client, world['acme_admin'], world['acme'], 'no-such-client', 'revoke')

        assert response.status_code == 404

    async def test_revoking_what_was_never_approved_writes_nothing(self, client, world):
        service = await _shipped(client)

        response = await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')

        assert response.status_code == 200
        assert response.json()['approved'] is False
        assert await OrganisationExtensionApprovalDB().ever_approved_client_ids(world['acme']) == set()

    async def test_each_decision_is_audited_with_the_extension_and_the_organisation(self, client, world):
        service = await _shipped(client)

        await _decide(client, world['root'], world['globex'], service.client_id, 'approve')
        await _decide(client, world['root'], world['globex'], service.client_id, 'revoke')

        rows = audit_rows(target_type='registered_client', target_id=service.client_id, org_id=world['globex'])
        decisions = [(row['detail']['decision'], row['route']) for row in rows]
        assert ('approved', '/v1/portal/orgs/{org_id}/extensions/{client_id}/approve') in decisions
        assert ('revoked', '/v1/portal/orgs/{org_id}/extensions/{client_id}/revoke') in decisions
        for row in rows:
            assert row['detail']['org_id'] == world['globex']
            assert row['detail']['organisation'] == 'Globex'
            assert row['detail']['client'] == 'Codeindex'
            assert row['detail']['extension'] == EXTENSION

    async def test_the_server_page_counts_the_organisations_that_approved(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])
        await _decide(client, world['globex_admin'], world['globex'], service.client_id, 'revoke')

        listed = (await client.get('/portal/clients', headers=world['root'])).json()
        detail = (await client.get(f'/portal/clients/{service.client_id}', headers=world['root'])).json()

        assert [entry['approved_organisations'] for entry in listed] == [1]
        assert detail['approved_organisations'] == 1


class TestTheServiceGetsTokensOnlyWhereApproved:
    async def test_no_token_for_an_organisation_that_has_not_approved(self, client, world):
        service = await _shipped(client)

        response = await _service_token(client, service, world['acme'])

        assert response.status_code == 400
        assert response.json()['error'] == 'invalid_target'
        assert 'has not approved' in response.json()['error_description']

    async def test_approval_enables_it_there_and_nowhere_else(self, client, world):
        service = await _shipped(client)

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'approve')

        assert (await _service_token(client, service, world['acme'])).status_code == 200
        assert (await _service_token(client, service, world['globex'])).status_code == 400

    async def test_revocation_cuts_off_a_token_already_issued(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        headers = auth_header((await _service_token(client, service, world['acme'])).json()['access_token'])
        assert (await client.get('/directory/organisation', headers=headers)).status_code == 200

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')

        refused = await client.get('/directory/organisation', headers=headers)
        assert refused.status_code == 401
        assert refused.json()['detail'] == 'This organisation has not approved this client'
        assert (await _service_token(client, service, world['acme'])).status_code == 400
        notified = await client.post('/service-notifications', headers=headers, json={'notifications': []})
        assert notified.status_code == 401

    async def test_approving_again_lets_it_back(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'approve')

        assert (await _service_token(client, service, world['acme'])).status_code == 200

    async def test_server_revocation_wins_over_an_organisations_approval(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        headers = auth_header((await _service_token(client, service, world['acme'])).json()['access_token'])

        revoked = await client.post(f'/portal/clients/{service.client_id}/revoke', headers=world['root'])
        assert revoked.status_code == 200, revoked.text

        assert (await _service_token(client, service, world['acme'])).status_code == 401
        assert (await client.get('/directory/organisation', headers=headers)).status_code == 401
        assert not await OrganisationExtensionGate().allows(world['acme'], service.client_id)

    async def test_it_serves_only_the_organisations_that_approved(self, client, world, org_db):
        from app.db.sql.group_extensions import GroupExtensionsDB
        from app.services.portal.default_group import DefaultGroup

        service = await _shipped(client)
        for org_id, owner in ((world['acme'], world['ada']), (world['globex'], world['gus'])):
            group = await DefaultGroup().ensure_for_user(owner, org_id)
            await GroupExtensionsDB().enable(org_id, str(group.id), EXTENSION, owner)
        await service.approve_in(world['acme'])
        follower = await client.post(
            '/oauth/token', data=service.authenticated('client_credentials', scope='revocations')
        )
        headers = auth_header(follower.json()['access_token'])

        served = (await client.get('/organisations/served', headers=headers)).json()

        assert [entry['org_id'] for entry in served['organisations']] == [world['acme']]


class TestPeopleGetTokensForItOnlyWhereApproved:
    async def test_a_persons_exchange_for_its_url_needs_their_organisations_approval(self, client, world):
        service = await _shipped(client)
        session = make_token(world['max'], org_id=world['acme'])

        refused = await _exchange(client, session, service.base_url)
        assert refused.status_code == 400
        assert refused.json()['error'] == 'invalid_target'

        await service.approve_in(world['acme'])
        assert (await _exchange(client, session, service.base_url)).status_code == 200

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')
        assert (await _exchange(client, session, service.base_url)).status_code == 400

    async def test_a_url_no_service_registered_still_needs_nothing(self, client, world):
        session = make_token(world['max'], org_id=world['acme'])

        response = await _exchange(client, session, 'https://dev-only.example.com')

        assert response.status_code == 200, response.text

    async def test_a_server_revoked_services_url_is_refused_even_if_approved_here(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        await client.post(f'/portal/clients/{service.client_id}/revoke', headers=world['root'])

        response = await _exchange(client, make_token(world['max'], org_id=world['acme']), service.base_url)

        assert response.status_code == 400

    async def test_an_apps_exchange_for_its_url_needs_its_organisations_approval(self, client, world):
        service = await _shipped(client)
        app = RegisteredService(kind='app', name='Bot', base_url='https://bot.example.com', org_id=world['acme'])
        await app.approve()
        app_token = (await client.post('/oauth/token', data=app.authenticated('client_credentials'))).json()[
            'access_token'
        ]

        # Registered as the portal does, with its own switch on: only the organisation's approval is left to decide.
        await AppsDB().add(world['acme'], OrgApp(app_id=app.client_id, owner_user_id=world['max']))
        await AppExtensionsDB().enable(world['acme'], app.client_id, EXTENSION, None)

        assert (await _exchange(client, app_token, service.base_url)).status_code == 400
        await service.approve_in(world['acme'])
        assert (await _exchange(client, app_token, service.base_url)).status_code == 200


class TestSigningInToItsPortalOnlyWhereApproved:
    async def _authorize(self, client, world, service: RegisteredService, org_id: str) -> httpx.Response:
        return await client.post(
            '/portal/oauth/authorize',
            headers=auth_header(make_token(world['max'])),
            json={
                'client_id': service.client_id,
                'redirect_uri': REDIRECT_URI,
                'organisation': org_id,
                'code_challenge': CHALLENGE,
                'state': 's',
            },
        )

    async def test_only_approving_organisations_are_offered(self, client, world):
        service = await _shipped(client)

        async def offered() -> list[str]:
            response = await client.get(
                '/portal/oauth/request',
                params={'client_id': service.client_id, 'redirect_uri': REDIRECT_URI},
                headers=auth_header(make_token(world['max'])),
            )
            return [choice['org_id'] for choice in response.json()['organisations']]

        assert await offered() == []
        await service.approve_in(world['globex'])
        assert await offered() == []
        await service.approve_in(world['acme'])
        assert await offered() == [world['acme']]

    async def test_no_code_for_an_organisation_that_has_not_approved(self, client, world):
        service = await _shipped(client)

        response = await self._authorize(client, world, service, world['acme'])

        assert response.status_code == 403
        assert response.json()['detail'] == 'This organisation has not approved this application'

    async def test_a_code_issued_before_a_revocation_is_not_redeemed(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        code = parse_qs(
            urlsplit((await self._authorize(client, world, service, world['acme'])).json()['redirect_to']).query
        )['code'][0]
        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')

        response = await client.post(
            '/oauth/token',
            data=service.authenticated(
                'authorization_code', code=code, redirect_uri=REDIRECT_URI, code_verifier=VERIFIER
            ),
        )

        assert response.status_code == 400
        assert response.json()['error'] == 'invalid_grant'

    async def test_a_sign_in_stops_renewing_once_revoked(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        code = parse_qs(
            urlsplit((await self._authorize(client, world, service, world['acme'])).json()['redirect_to']).query
        )['code'][0]
        issued = await client.post(
            '/oauth/token',
            data=service.authenticated(
                'authorization_code', code=code, redirect_uri=REDIRECT_URI, code_verifier=VERIFIER
            ),
        )
        refresh = issued.json()['refresh_token']
        renewed = await client.post('/oauth/token', data=service.authenticated('refresh_token', refresh_token=refresh))
        assert renewed.status_code == 200, renewed.text

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')

        refused = await client.post('/oauth/token', data=service.authenticated('refresh_token', refresh_token=refresh))
        assert refused.status_code == 400
        assert refused.json()['error'] == 'invalid_grant'


class TestItsExtensionReachesOnlyApprovingOrganisations:
    async def _person_listing(self, client, world) -> list[str]:
        response = await client.get('/extensions', headers=world['acme_member'])
        assert response.status_code == 200, response.text
        return [entry['extension_id'] for entry in response.json()['extensions']]

    async def test_the_group_tab_offers_only_approved_ones(self, client, world):
        from app.services.portal.default_group import DefaultGroup

        service = await _shipped(client)
        group = await DefaultGroup().ensure_for_user(world['max'], world['acme'])
        tab = f'/portal/groups/{group.id}/extensions'

        assert (await client.get(tab, headers=world['acme_admin'])).json() == {'extensions': []}
        switched = await client.put(f'{tab}/{EXTENSION}', json={'enabled': True}, headers=world['acme_admin'])
        assert switched.status_code == 404

        await service.approve_in(world['acme'])

        assert [
            entry['extension_id'] for entry in (await client.get(tab, headers=world['acme_admin'])).json()['extensions']
        ] == [EXTENSION]
        switched = await client.put(f'{tab}/{EXTENSION}', json={'enabled': True}, headers=world['acme_admin'])
        assert switched.status_code == 204

    async def test_switched_on_but_not_approved_reaches_nobody(self, client, world):
        from app.db.sql.group_extensions import GroupExtensionsDB
        from app.services.portal.default_group import DefaultGroup

        service = await _shipped(client)
        group = await DefaultGroup().ensure_for_user(world['max'], world['acme'])
        await GroupExtensionsDB().enable(world['acme'], str(group.id), EXTENSION, world['ada'])

        assert await self._person_listing(client, world) == []
        assert (await client.get(f'/extensions/{EXTENSION}/bundle', headers=world['acme_member'])).status_code == 404

        await service.approve_in(world['acme'])
        assert await self._person_listing(client, world) == [EXTENSION]
        listed = (await client.get('/extensions', headers=world['acme_member'])).json()
        assert listed['priority'] == [EXTENSION]
        assert (await client.get(f'/extensions/{EXTENSION}/bundle', headers=world['acme_member'])).status_code == 200

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')
        listed = (await client.get('/extensions', headers=world['acme_member'])).json()
        assert listed['extensions'] == []
        assert listed['priority'] == []
        assert (await client.get(f'/extensions/{EXTENSION}/bundle', headers=world['acme_member'])).status_code == 404

    async def test_an_apps_list_offers_and_gets_only_approved_ones(self, client, world):
        service = await _shipped(client)
        app = RegisteredService(kind='app', name='Bot', base_url='', org_id=world['acme'])
        registered = await client.post(
            '/portal/apps',
            json={'name': 'Bot', 'owner_user_id': world['ada'], 'jwks': {'keys': [app.public.as_dict()]}},
            headers=world['acme_admin'],
        )
        assert registered.status_code == 201, registered.text
        app.client_id = str(registered.json()['app_id'])
        tab = f'/portal/apps/{app.client_id}/extensions'

        assert (await client.get(tab, headers=world['acme_admin'])).json()['extensions'] == []
        assert (
            await client.put(f'{tab}/{EXTENSION}', json={'enabled': True}, headers=world['acme_admin'])
        ).status_code == 404

        await service.approve_in(world['acme'])
        assert (
            await client.put(f'{tab}/{EXTENSION}', json={'enabled': True}, headers=world['acme_admin'])
        ).status_code in (200, 204)
        app_token = (await client.post('/oauth/token', data=app.authenticated('client_credentials'))).json()[
            'access_token'
        ]
        listed = (await client.get('/extensions', headers=auth_header(app_token))).json()
        assert [entry['extension_id'] for entry in listed['extensions']] == [EXTENSION]

        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')
        listed = (await client.get('/extensions', headers=auth_header(app_token))).json()
        assert listed['extensions'] == []

    async def test_a_held_update_still_waits_for_the_super_admin(self, client, world):
        from app.services.portal.default_group import DefaultGroup

        service = await _shipped(client)
        await service.approve_in(world['acme'])
        group = await DefaultGroup().ensure_for_user(world['max'], world['acme'])
        await client.put(
            f'/portal/groups/{group.id}/extensions/{EXTENSION}', json={'enabled': True}, headers=world['acme_admin']
        )
        wider = ExtensionBundle.of(
            {
                'id': EXTENSION,
                'version': '2.0.0',
                'name': 'Codeindex',
                'permissions': {'egress': ['https://x.example.com']},
            }
        )
        upload = await client.put(
            f'/clients/{service.client_id}/extension',
            content=wider.archive,
            headers={
                'Content-Type': 'application/gzip',
                'X-Igni-Bundle-Signature': wider.signed_by(service, extension=EXTENSION, version='2.0.0'),
            },
        )
        assert upload.json()['held'] is True

        listed = (await client.get('/extensions', headers=world['acme_member'])).json()

        assert [entry['version'] for entry in listed['extensions']] == ['1.0.0']


class TestErasureExportAndDeletionReachWhatMayHoldTheData:
    @pytest.fixture
    def calls(self, monkeypatch) -> list[httpx.Request]:
        recorded: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            recorded.append(request)
            return httpx.Response(204) if request.method == 'DELETE' else httpx.Response(200, json={'sections': []})

        monkeypatch.setattr(
            ServiceSubjects, '_client', lambda self: httpx.AsyncClient(transport=httpx.MockTransport(handler))
        )
        return recorded

    async def test_a_service_never_approved_here_is_not_asked(self, client, world, calls):
        never = await _shipped(client)
        approved = await _shipped(client, extension_id='igni.docchain')
        await approved.approve_in(world['acme'])

        erased = await ServiceSubjects().erase(world['max'], org_id=world['acme'])
        exported = await ServiceSubjects().export(world['max'], org_id=world['acme'])

        assert erased == ['DocChain']
        assert sorted(exported.sections) == ['DocChain']
        assert {request.url.host for request in calls} == {'docchain.example.com'}
        assert never.base_url not in {f'https://{request.url.host}' for request in calls}

    async def test_a_service_the_organisation_revoked_is_still_asked_to_erase(self, client, world, calls):
        service = await _shipped(client)
        await service.approve_in(world['acme'])
        await _decide(client, world['acme_admin'], world['acme'], service.client_id, 'revoke')

        erased = await ServiceSubjects().erase(world['max'], org_id=world['acme'])

        assert erased == ['Codeindex']
        assert [request.method for request in calls] == ['DELETE']

    async def test_a_deleted_organisation_is_told_to_what_it_ever_approved(self, client, world):
        never = await _shipped(client)
        approved = await _shipped(client, extension_id='igni.docchain')
        revoked = await _shipped(client, extension_id='igni.notes')
        await approved.approve_in(world['globex'])
        await revoked.approve_in(world['globex'])
        await _decide(client, world['globex_admin'], world['globex'], revoked.client_id, 'revoke')

        response = await client.delete(f'/portal/organizations/{world["globex"]}', headers=world['globex_admin'])
        assert response.status_code == 200, response.text

        from datetime import datetime, timedelta, timezone

        due = await OrganisationDeletionNoticeDB().take_due(
            now=datetime.now(timezone.utc) + timedelta(days=1), lease=timedelta(minutes=5), limit=10
        )
        told = {notice.client_id for notice in due if notice.org_id == world['globex']}
        assert told == {approved.client_id, revoked.client_id}
        assert never.client_id not in told
        with pytest.raises(OrganisationDetached):
            await OrganisationExtensionApprovalDB().ever_approved_client_ids(world['globex'])
