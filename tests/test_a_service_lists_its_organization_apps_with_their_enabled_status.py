"""A service gets a directory listing of its organisation's apps, with enabled status.

`GET /v1/directory/apps` returns a list of the calling service's organisation's
registered apps, with their `app_id`, `name`, and whether the calling
service's extension is switched on (`enabled`) for each app. Apps without
an enabled switch default to `false`. Spaces are not listed.
"""

from __future__ import annotations

import pytest

from tests.cloud_world import CloudOrg, shipped, token_for

pytestmark = pytest.mark.anyio


class TestDirectoryApps:
    async def test_service_lists_apps_with_their_enabled_status(self, client):
        """The directory endpoint lists apps with their extension's enabled status."""
        acme = await CloudOrg(client).create()
        app1 = await acme.app('app-1')
        app2 = await acme.app('app-2')

        service = await shipped(client, 'igni.artifacts')

        enable_response = await client.put(
            f'/portal/apps/{app1.client_id}/extensions/igni.artifacts',
            json={'enabled': True},
            headers=acme.admin,
        )
        assert enable_response.status_code == 204, enable_response.text

        service_headers = await token_for(client, service, organisation=acme.org_id)

        list_response = await client.get('/directory/apps', headers=service_headers)

        assert list_response.status_code == 200, list_response.text
        apps = list_response.json()['apps']
        assert len(apps) == 2

        app1_entry = next((a for a in apps if a['app_id'] == app1.client_id), None)
        assert app1_entry is not None
        assert app1_entry['name'] == 'app-1'
        assert app1_entry['enabled'] is True

        app2_entry = next((a for a in apps if a['app_id'] == app2.client_id), None)
        assert app2_entry is not None
        assert app2_entry['name'] == 'app-2'
        assert app2_entry['enabled'] is False

    async def test_service_without_extension_returns_empty_list(self, client):
        """A service with no extension returns an empty apps list."""
        acme = await CloudOrg(client).create()
        await acme.app('app-1')

        from tests.registered_service import RegisteredService
        service = RegisteredService(name='noext', base_url='https://noext.example.com')
        await service.approve()
        await service.approve_everywhere()

        service_headers = await token_for(client, service, organisation=acme.org_id)

        list_response = await client.get('/directory/apps', headers=service_headers)

        assert list_response.status_code == 200, list_response.text
        assert list_response.json()['apps'] == []
