"""An app trading its token for a service's URL is refused if the service's extension is switched off.

An org admin may switch a service's extension off for a specific app at
`PUT /v1/portal/apps/{id}/extensions/{ext}`, which removes the row from
org_app_extensions. The app must refuse the token exchange with the same
`invalid_target` error as an unapproved organisation, so the app cannot
reach the service until the admin switches it back on.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from tests.cloud_world import CloudOrg, shipped

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'


class TestAppExtensionSwitch:
    async def test_app_cannot_exchange_for_service_with_extension_switched_off(self, client):
        """An app's token exchange fails when the service's extension is off."""
        acme = await CloudOrg(client).create()
        app = await acme.app('review-bot')

        service = await shipped(client, 'igni.artifacts')
        service_url = service.base_url

        app_token_response = await client.post(
            '/oauth/token',
            data=app.authenticated('client_credentials', organisation=acme.org_id),
        )
        assert app_token_response.status_code == 200, app_token_response.text
        app_token = str(app_token_response.json()['access_token'])

        exchange_response = await client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': app_token,
                'subject_token_type': ACCESS,
                'audience': service_url,
            },
        )

        assert exchange_response.status_code == 400, exchange_response.text
        assert exchange_response.json()['error'] == 'invalid_target'
        assert 'not enabled' in exchange_response.json()['error_description']

    async def test_app_can_exchange_for_service_with_extension_switched_on(self, client):
        """An app's token exchange succeeds when the service's extension is on."""
        acme = await CloudOrg(client).create()
        app = await acme.app('review-bot')

        service = await shipped(client, 'igni.artifacts')
        service_url = service.base_url

        list_exts = await client.get(f'/portal/apps/{app.client_id}/extensions', headers=acme.admin)
        assert list_exts.status_code == 200, list_exts.text
        exts = list_exts.json()['extensions']
        artifacts_ext = next((e for e in exts if e['extension_id'] == 'igni.artifacts'), None)
        assert artifacts_ext is not None, f"igni.artifacts not found in {exts}"

        enable_response = await client.put(
            f'/portal/apps/{app.client_id}/extensions/igni.artifacts',
            json={'enabled': True},
            headers=acme.admin,
        )
        assert enable_response.status_code == 204, enable_response.text

        app_token_response = await client.post(
            '/oauth/token',
            data=app.authenticated('client_credentials', organisation=acme.org_id),
        )
        assert app_token_response.status_code == 200, app_token_response.text
        app_token = str(app_token_response.json()['access_token'])

        exchange_response = await client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': app_token,
                'subject_token_type': ACCESS,
                'audience': service_url,
            },
        )

        assert exchange_response.status_code == 200, exchange_response.text
        assert 'access_token' in exchange_response.json()


class TestASpaceFollowsItsApp:
    @pytest.fixture(autouse=True)
    def secret_key(self, monkeypatch):
        """A new space's credential is kept encrypted until it is picked up."""
        monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())

    async def _space_exchange(self, client, acme: CloudOrg, app, service_url: str):
        headers = await acme.app_token(app)
        declared = await client.put(f'/apps/{app.client_id}/spaces/learner-1', headers=headers)
        assert declared.status_code in (200, 201), declared.text
        app_token = headers['Authorization'].removeprefix('Bearer ')
        space = await client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': app_token,
                'subject_token_type': ACCESS,
                'space': declared.json()['space_id'],
            },
        )
        assert space.status_code == 200, space.text
        return await client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': space.json()['access_token'],
                'subject_token_type': ACCESS,
                'audience': service_url,
            },
        )

    async def test_a_space_is_refused_a_service_its_app_has_switched_off(self, client):
        acme = await CloudOrg(client).create()
        app = await acme.app('tutor')
        service = await shipped(client, 'igni.artifacts')

        refused = await self._space_exchange(client, acme, app, service.base_url)

        assert refused.status_code == 400, refused.text
        assert refused.json()['error'] == 'invalid_target'

    async def test_a_space_gets_a_service_its_app_has_switched_on(self, client):
        acme = await CloudOrg(client).create()
        app = await acme.app('tutor')
        service = await shipped(client, 'igni.artifacts')
        switched = await client.put(
            f'/portal/apps/{app.client_id}/extensions/igni.artifacts', json={'enabled': True}, headers=acme.admin
        )
        assert switched.status_code == 204, switched.text

        granted = await self._space_exchange(client, acme, app, service.base_url)

        assert granted.status_code == 200, granted.text
