"""A VM profile lists the host names its VMs may reach on the internet; the producers feed carries the list to
Fleet, which enforces it per VM (`docs/design/per-profile-egress.md` in Fleet).
"""

from __future__ import annotations

import re

from pydantic import ValidationError
import pytest

from app.api.base_v1.schema.egress_host import EgressHost
from app.api.base_v1.schema.vm_profiles import VmProfileSettings
from app.services.cloud.vm_profile_versions import ProfileVersion
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows
from tests.test_vm_profiles import _served

pytestmark = pytest.mark.anyio

HOSTS = [
    {'host': 'api.isora.example', 'ports': [443]},
    {'host': '*.saltycloud.example', 'ports': [8443, 443]},
    {'host': 'files.partner.example'},
]
PROFILE = {'name': 'Isora', 'memory_mib': 2048, 'vcpus': 1, 'internet': True, 'egress_hosts': HOSTS}


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _create(client, acme: CloudOrg, body: dict) -> dict:
    response = await client.post(f'/portal/orgs/{acme.org_id}/vm-profiles', json=body, headers=acme.admin)
    assert response.status_code == 201, response.text
    return response.json()


class TestTheList:
    @pytest.mark.parametrize(
        'given, kept',
        [
            ('API.Example.COM', 'api.example.com'),
            ('api.example.com.', 'api.example.com'),
            ('*.example.com', '*.example.com'),
            ('xn--bcher-kva.example', 'xn--bcher-kva.example'),
            ('a-b.c-d.example', 'a-b.c-d.example'),
        ],
    )
    def test_a_host_is_kept_in_its_one_spelling(self, given, kept):
        assert EgressHost(host=given).host == kept

    @pytest.mark.parametrize(
        'host',
        [
            'https://api.example.com',
            'api.example.com:443',
            '10.0.0.1',
            'api.*.example.com',
            '*.com',
            '*',
            'example',
            '-bad.example.com',
            'bad-.example.com',
            'under_score.example.com',
            'a..example.com',
            ('a' * 64) + '.example.com',
            '.'.join(['abcdefghij'] * 24) + '.example',
        ],
    )
    def test_anything_but_a_host_name_is_refused(self, host):
        with pytest.raises(ValidationError):
            EgressHost(host=host)

    @pytest.mark.parametrize('ports', [[0], [65536], [-1], list(range(1, 18))])
    def test_ports_are_1_to_65535_and_at_most_16(self, ports):
        with pytest.raises(ValidationError):
            EgressHost(host='api.example.com', ports=ports)

    def test_ports_are_kept_once_in_order(self):
        assert EgressHost(host='api.example.com', ports=[8443, 443, 443]).ports == [443, 8443]

    def test_a_host_is_listed_once(self):
        with pytest.raises(ValidationError, match='listed twice'):
            VmProfileSettings(name='p', egress_hosts=[{'host': 'a.example'}, {'host': 'A.example.'}])

    def test_at_most_64_hosts(self):
        with pytest.raises(ValidationError):
            VmProfileSettings(name='p', egress_hosts=[{'host': f'h{n}.example'} for n in range(65)])

    def test_an_empty_list_leaves_every_existing_version_as_it_was(self):
        """Adding the field must not re-provision every VM: an empty list is left out of the digest."""
        settings = VmProfileSettings(name='p')
        assert ProfileVersion.of('id', settings) == ProfileVersion.of('id', settings.model_copy())
        values = settings.model_dump(mode='json')
        for field in ('egress_hosts', *ProfileVersion.ENFORCED_IN_THE_VM):
            values.pop(field)
        for field, then in ProfileVersion.LATER_FIELDS.items():
            if field in values and values[field] in then:
                values.pop(field)
        assert ProfileVersion.of('id', settings) == ProfileVersion.digest({'id': 'id', **values})


class TestTheProfile:
    async def test_an_admin_saves_the_list_and_reads_it_back(self, client, acme):
        made = await _create(client, acme, PROFILE)

        assert made['egress_hosts'] == [
            {'host': 'api.isora.example', 'ports': [443]},
            {'host': '*.saltycloud.example', 'ports': [443, 8443]},
            {'host': 'files.partner.example', 'ports': []},
        ]
        got = await client.get(f'/portal/orgs/{acme.org_id}/vm-profiles/{made["id"]}', headers=acme.admin)
        assert got.json()['egress_hosts'] == made['egress_hosts']

    async def test_a_changed_list_is_a_new_version(self, client, acme):
        made = await _create(client, acme, PROFILE)

        replaced = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-profiles/{made["id"]}',
            json={**PROFILE, 'egress_hosts': HOSTS[:1]},
            headers=acme.admin,
        )

        assert replaced.status_code == 200, replaced.text
        assert replaced.json()['version'] != made['version']
        assert replaced.json()['packages_version'] == made['packages_version']

    async def test_a_bad_list_is_refused_with_the_reason(self, client, acme):
        response = await client.post(
            f'/portal/orgs/{acme.org_id}/vm-profiles',
            json={**PROFILE, 'egress_hosts': [{'host': 'https://api.isora.example/v1'}]},
            headers=acme.admin,
        )

        assert response.status_code == 422, response.text
        assert 'not a host name' in response.text

    async def test_the_save_is_audited_with_the_hosts(self, client, acme):
        made = await _create(client, acme, PROFILE)

        rows = [row for row in audit_rows(target_id=made['id']) if row['method'] == 'POST']
        assert rows and rows[0]['detail']['egress_hosts'] == [
            'api.isora.example',
            '*.saltycloud.example',
            'files.partner.example',
        ]


class TestTheFeed:
    async def test_the_feed_carries_the_list_to_the_gateway(self, client, acme):
        made = await _create(client, acme, PROFILE)
        app = await acme.app()
        await client.put(
            f'/portal/orgs/{acme.org_id}/apps/{app.client_id}/vm-profile',
            json={'profile_id': made['id']},
            headers=acme.admin,
        )

        served = (await _served(client, await platform(client), 'app', app.client_id))['profile']

        assert served['internet'] is True
        assert served['egress_hosts'] == made['egress_hosts']
        # As Fleet's `HostRule` (deny_unknown_fields) and `validate` read it: `host`, `ports` as u16 1-65535, at
        # most 16; the name after a leading `*.` lower case, two labels or more, each 1-63 of `a-z 0-9 -`.
        for rule in served['egress_hosts']:
            assert set(rule) <= {'host', 'ports'}
            assert all(isinstance(p, int) and 1 <= p <= 65535 for p in rule['ports']) and len(rule['ports']) <= 16
            name = rule['host'].removeprefix('*.')
            labels = name.split('.')
            assert len(name) <= 253 and len(labels) >= 2
            assert all(re.fullmatch(r'(?!-)[a-z0-9-]{1,63}(?<!-)', label) for label in labels), rule['host']

    async def test_a_profile_without_a_list_serves_an_empty_one(self, client, acme):
        app = await acme.app()

        served = (await _served(client, await platform(client), 'app', app.client_id))['profile']

        assert served['egress_hosts'] == []
