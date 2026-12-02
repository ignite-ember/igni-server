"""A super admin makes an extension available to every organisation, or only to chosen ones.

Every extension starts available to every organisation. Narrowed to chosen
ones, it acts nowhere else: no service token, no call naming another
organisation, no token for its URL, no sign-in to its portal, no listing.
An organisation's earlier approval is kept and counts again once it is
chosen again; revoking always works; erasure still reaches a service an
organisation once let in.
"""

from __future__ import annotations

import httpx
import pytest

from app.db.sql.group_extensions import GroupExtensionsDB
from app.db.sql.organisation_extension_approvals import OrganisationExtensionApprovalDB
from app.services.identity.service_subjects import ServiceSubjects
from app.services.identity.token_requests import ACCESS_TOKEN_TYPE, TOKEN_EXCHANGE
from app.services.portal.default_group import DefaultGroup
from tests.conftest import audit_rows, auth_header, create_org, create_user, make_token
from tests.registered_service import ExtensionBundle, REDIRECT_URI, RegisteredService

pytestmark = pytest.mark.anyio

EXTENSION = 'igni.codeindex'


async def _shipped(client) -> RegisteredService:
    service = RegisteredService(name='Codeindex', base_url='https://codeindex.example.com')
    await service.approve()
    manifest = {'id': EXTENSION, 'version': '1.0.0', 'name': 'Codeindex', 'permissions': {'service': ['messages']}}
    bundle = ExtensionBundle.of(manifest)
    response = await client.put(
        f'/clients/{service.client_id}/extension',
        content=bundle.archive,
        headers={
            'Content-Type': 'application/gzip',
            'X-Igni-Bundle-Signature': bundle.signed_by(service, extension=EXTENSION, version='1.0.0'),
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


async def _restrict(client, world, service: RegisteredService, *org_ids: str) -> httpx.Response:
    return await client.put(
        f'/portal/clients/{service.client_id}/availability',
        json={'available_to': 'chosen', 'org_ids': list(org_ids)},
        headers=world['root'],
    )


async def _widen(client, world, service: RegisteredService) -> httpx.Response:
    return await client.put(
        f'/portal/clients/{service.client_id}/availability', json={'available_to': 'all'}, headers=world['root']
    )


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


class TestTheSuperAdminChooses:
    async def test_an_extension_starts_available_to_every_organisation(self, client, world):
        service = await _shipped(client)

        listed = (await client.get('/portal/clients', headers=world['root'])).json()
        detail = (await client.get(f'/portal/clients/{service.client_id}', headers=world['root'])).json()

        assert [(e['available_to'], e['available_org_ids']) for e in listed] == [('all', [])]
        assert (detail['available_to'], detail['available_org_ids']) == ('all', [])

    async def test_choosing_organisations_is_shown_and_audited(self, client, world):
        service = await _shipped(client)

        response = await _restrict(client, world, service, world['acme'])
        listed = (await client.get('/portal/clients', headers=world['root'])).json()

        assert response.status_code == 200, response.text
        assert (response.json()['available_to'], response.json()['available_org_ids']) == ('chosen', [world['acme']])
        assert listed[0]['available_org_ids'] == [world['acme']]
        [row] = [r for r in audit_rows(target_id=service.client_id) if r['route'].endswith('/availability')]
        assert row['detail'] == {
            'client': 'Codeindex',
            'mode': {'from': 'all', 'to': 'chosen'},
            'organisations': {'from': '', 'to': world['acme']},
        }

    async def test_widening_again_forgets_the_choice(self, client, world):
        service = await _shipped(client)
        await _restrict(client, world, service, world['acme'])

        response = await _widen(client, world, service)

        assert (response.json()['available_to'], response.json()['available_org_ids']) == ('all', [])

    async def test_an_org_admin_cannot_choose(self, client, world):
        service = await _shipped(client)

        response = await client.put(
            f'/portal/clients/{service.client_id}/availability',
            json={'available_to': 'chosen', 'org_ids': [world['acme']]},
            headers=world['acme_admin'],
        )

        assert response.status_code == 403

    async def test_an_unknown_organisation_or_client_is_refused(self, client, world):
        service = await _shipped(client)

        unknown_org = await _restrict(client, world, service, world['acme'], 'no-such-org')
        unknown_client = await _restrict(client, world, RegisteredService.of_client_id('nope'), world['acme'])

        assert unknown_org.status_code == 422
        assert 'no-such-org' in unknown_org.json()['detail']
        assert unknown_client.status_code == 404
        assert (await client.get(f'/portal/clients/{service.client_id}', headers=world['root'])).json()[
            'available_to'
        ] == 'all'

    async def test_a_platform_client_serves_everyone_and_cannot_be_narrowed(self, client, world):
        platform = RegisteredService(kind='platform', name='Gateway', base_url='https://gateway.example.com')
        await platform.approve()

        response = await _restrict(client, world, platform, world['acme'])

        assert response.status_code == 400


class TestItActsOnlyInChosenOrganisations:
    async def test_service_tokens_and_calls_only_for_a_chosen_organisation(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])
        held = auth_header((await _service_token(client, service, world['globex'])).json()['access_token'])

        await _restrict(client, world, service, world['acme'])

        assert (await _service_token(client, service, world['acme'])).status_code == 200
        refused = await _service_token(client, service, world['globex'])
        assert (refused.status_code, refused.json()['error']) == (400, 'invalid_target')
        assert (await client.get('/directory/organisation', headers=held)).status_code == 401

    async def test_a_persons_token_for_its_url_only_in_a_chosen_organisation(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])

        await _restrict(client, world, service, world['acme'])

        assert (
            await _exchange(client, make_token(world['ada'], org_id=world['acme']), service.base_url)
        ).status_code == 200
        assert (
            await _exchange(client, make_token(world['gus'], org_id=world['globex']), service.base_url)
        ).status_code == 400

    async def test_its_extension_is_listed_only_in_a_chosen_organisation(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])
        for org_id, owner in ((world['acme'], world['ada']), (world['globex'], world['gus'])):
            group = await DefaultGroup().ensure_for_user(owner, org_id)
            await GroupExtensionsDB().enable(org_id, str(group.id), EXTENSION, owner)

        await _restrict(client, world, service, world['acme'])

        acme = (await client.get('/extensions', headers=world['acme_admin'])).json()
        globex = (await client.get('/extensions', headers=world['globex_admin'])).json()
        assert [e['extension_id'] for e in acme['extensions']] == [EXTENSION]
        assert globex['extensions'] == []
        assert (await client.get(f'/extensions/{EXTENSION}/bundle', headers=world['globex_admin'])).status_code == 404

    async def test_signing_in_to_its_portal_only_for_a_chosen_organisation(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])
        await _restrict(client, world, service, world['acme'])

        async def offered(user_id: str) -> list[str]:
            response = await client.get(
                '/portal/oauth/request',
                params={'client_id': service.client_id, 'redirect_uri': REDIRECT_URI},
                headers=auth_header(make_token(user_id)),
            )
            return [choice['org_id'] for choice in response.json()['organisations']]

        refused = await client.post(
            '/portal/oauth/authorize',
            headers=auth_header(make_token(world['gus'])),
            json={
                'client_id': service.client_id,
                'redirect_uri': REDIRECT_URI,
                'organisation': world['globex'],
                'code_challenge': 'c' * 43,
                'state': 's',
            },
        )

        assert await offered(world['ada']) == [world['acme']]
        assert await offered(world['gus']) == []
        assert refused.status_code == 403

    async def test_it_serves_only_chosen_organisations(self, client, world):
        service = await _shipped(client)
        for org_id, owner in ((world['acme'], world['ada']), (world['globex'], world['gus'])):
            group = await DefaultGroup().ensure_for_user(owner, org_id)
            await GroupExtensionsDB().enable(org_id, str(group.id), EXTENSION, owner)
        await service.approve_in(world['acme'], world['globex'])
        await _restrict(client, world, service, world['globex'])
        follower = await client.post(
            '/oauth/token', data=service.authenticated('client_credentials', scope='revocations')
        )

        served = (
            await client.get('/organisations/served', headers=auth_header(follower.json()['access_token']))
        ).json()

        assert [entry['org_id'] for entry in served['organisations']] == [world['globex']]

    async def test_the_server_page_counts_only_chosen_approving_organisations(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['acme'], world['globex'])

        await _restrict(client, world, service, world['acme'])

        listed = (await client.get('/portal/clients', headers=world['root'])).json()
        detail = (await client.get(f'/portal/clients/{service.client_id}', headers=world['root'])).json()
        assert (listed[0]['approved_organisations'], detail['approved_organisations']) == (1, 1)


class TestAnOrganisationNotChosen:
    async def test_does_not_see_it_and_cannot_approve_it(self, client, world):
        service = await _shipped(client)
        await _restrict(client, world, service, world['acme'])

        globex = (await client.get(f'/portal/orgs/{world["globex"]}/extensions', headers=world['globex_admin'])).json()
        acme = (await client.get(f'/portal/orgs/{world["acme"]}/extensions', headers=world['acme_admin'])).json()
        approved = await client.post(
            f'/portal/orgs/{world["globex"]}/extensions/{service.client_id}/approve', headers=world['globex_admin']
        )

        assert globex['extensions'] == []
        assert [e['client_id'] for e in acme['extensions']] == [service.client_id]
        assert approved.status_code == 404
        assert await OrganisationExtensionApprovalDB().ever_approved_client_ids(world['globex']) == set()

    async def test_keeps_its_approval_and_gets_it_back_when_chosen_again(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['globex'])
        await _restrict(client, world, service, world['acme'])
        assert (await _service_token(client, service, world['globex'])).status_code == 400

        await _restrict(client, world, service, world['acme'], world['globex'])

        assert (await _service_token(client, service, world['globex'])).status_code == 200
        listing = (await client.get(f'/portal/orgs/{world["globex"]}/extensions', headers=world['globex_admin'])).json()
        assert listing['extensions'][0]['approved'] is True

    async def test_gets_it_back_when_it_is_widened_to_every_organisation(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['globex'])
        await _restrict(client, world, service, world['acme'])

        await _widen(client, world, service)

        assert (await _service_token(client, service, world['globex'])).status_code == 200

    async def test_can_still_revoke_it_and_stays_revoked_when_chosen_again(self, client, world):
        service = await _shipped(client)
        await service.approve_in(world['globex'])
        await _restrict(client, world, service, world['acme'])

        revoked = await client.post(
            f'/portal/orgs/{world["globex"]}/extensions/{service.client_id}/revoke', headers=world['globex_admin']
        )
        await _widen(client, world, service)

        assert revoked.status_code == 200, revoked.text
        assert revoked.json()['approved'] is False
        assert (await _service_token(client, service, world['globex'])).status_code == 400

    async def test_is_still_reached_by_erasure_and_export(self, client, world, monkeypatch):
        calls: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            return httpx.Response(204) if request.method == 'DELETE' else httpx.Response(200, json={'sections': []})

        monkeypatch.setattr(
            ServiceSubjects, '_client', lambda self: httpx.AsyncClient(transport=httpx.MockTransport(handler))
        )
        service = await _shipped(client)
        await service.approve_in(world['globex'])
        await _restrict(client, world, service, world['acme'])

        erased = await ServiceSubjects().erase(world['gus'], org_id=world['globex'])
        exported = await ServiceSubjects().export(world['gus'], org_id=world['globex'])

        assert erased == ['Codeindex']
        assert sorted(exported.sections) == ['Codeindex']
