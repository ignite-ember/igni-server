"""The awake allowance is enforced: once a month's is used up the gateway is told to refuse new wakes, admins are
warned at 80% and 100%, and an organisation's admins set an allowance of their own under the super admin's ceiling.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re

import pytest
from sqlalchemy import text

from app.db.sql.tenancy import TenantSessions
from app.services.cloud.awake_allowance import AwakeAllowance
from tests.cloud_world import CloudOrg, make_super_admin, platform, shared_plane

_REPORT = '/platform/awake-time'
_REFUSED = '/platform/awake-quota'
_HOUR = 3600


def _start(minutes_ago: int) -> datetime:
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    moment = now - timedelta(minutes=minutes_ago)
    moment -= timedelta(minutes=moment.minute % 5)
    # Kept in this month and day, so the month's total is what the test sent.
    first = now.replace(day=1, hour=0, minute=0)
    return max(moment, first)


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


class _Cloud:
    """Reports awake time as the gateway does, and reads back what is refused and who was told."""

    def __init__(self, client, gateway: dict[str, str]) -> None:
        self.client = client
        self.gateway = gateway
        self._minutes = 60

    async def awake(self, org: CloudOrg, seconds: int) -> None:
        self._minutes += 5
        start = _start(self._minutes)
        body = {
            'interval_start': start.isoformat(),
            'interval_end': (start + timedelta(minutes=5)).isoformat(),
            'orgs': [{'org_id': org.org_id, 'awake_vm_seconds': seconds}],
        }
        response = await self.client.post(_REPORT, json=body, headers=self.gateway)
        assert response.status_code == 200, response.text

    async def refused(self) -> dict:
        """The answer, checked against what Fleet's gateway parses, as `{month, org_ids}` for the assertions."""
        response = await self.client.get(_REFUSED, headers=self.gateway)
        assert response.status_code == 200, response.text
        body = response.json()
        _parses_as_fleet_does(body)
        return {'month': _month(), 'org_ids': [entry['org_id'] for entry in body['over']]}

    @staticmethod
    async def told(org: CloudOrg) -> list[tuple[str, str]]:
        async with TenantSessions().session_scope(org.org_id) as session:
            rows = await session.execute(
                text("SELECT user_id, event_key FROM notifications WHERE kind = 'awake_allowance' ORDER BY event_key")
            )
            return [(str(row.user_id), str(row.event_key)) for row in rows]


@pytest.fixture
def cloud(client, gateway) -> _Cloud:
    return _Cloud(client, gateway)


def _parses_as_fleet_does(body: dict) -> None:
    """`crates/gateway/src/awake_quota.rs::parse`: `{"over": [{"org_id", "until"?, "message"?}]}`, `until` as
    `YYYY-MM-DDTHH:MM:SS[.f](Z|+00:00)` (`igni_licence::parse_utc`), `message` read to 200 characters."""
    assert set(body) == {'over'} and isinstance(body['over'], list)
    for entry in body['over']:
        assert set(entry) <= {'org_id', 'until', 'message'}
        assert isinstance(entry['org_id'], str) and entry['org_id']
        assert re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)', entry['until']), entry['until']
        assert isinstance(entry['message'], str) and 0 < len(entry['message']) <= 200


def _month() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m')


async def _ceiling(client, org: CloudOrg, seconds: int | None) -> dict:
    await make_super_admin(org.admin_id)
    response = await client.put(
        f'/portal/orgs/{org.org_id}/vm-quota', json={'awake_vm_seconds_per_month': seconds}, headers=org.admin
    )
    assert response.status_code == 200, response.text
    return response.json()


class TestRefusingWakes:
    async def test_an_organisation_under_its_allowance_is_not_refused(self, client, acme, cloud):
        await _ceiling(client, acme, 10 * _HOUR)
        await cloud.awake(acme, 7 * _HOUR)

        assert (await cloud.refused()) == {'month': _month(), 'org_ids': []}
        assert await cloud.told(acme) == []

    async def test_reaching_the_allowance_refuses_new_wakes_and_shows_it(self, client, acme, cloud):
        await _ceiling(client, acme, 10 * _HOUR)
        await cloud.awake(acme, 6 * _HOUR)
        await cloud.awake(acme, 4 * _HOUR)

        assert (await cloud.refused())['org_ids'] == [acme.org_id]
        entry = (await client.get(_REFUSED, headers=cloud.gateway)).json()['over'][0]
        now = datetime.now(timezone.utc)
        following = (now.replace(day=1) + timedelta(days=32)).replace(day=1)
        assert entry['until'] == f'{following:%Y-%m-01}T00:00:00Z'
        assert entry['message'].startswith('acme has used its 10 awake VM-hours for ')
        shown = (await client.get(f'/portal/orgs/{acme.org_id}/awake-time', headers=acme.admin)).json()
        assert (shown['exhausted'], shown['allowance_vm_seconds'], shown['enforced']) == (True, 10 * _HOUR, True)
        quota = (await client.get(f'/portal/orgs/{acme.org_id}/vm-quota', headers=acme.admin)).json()
        assert quota['exhausted'] is True

    async def test_a_part_of_an_hour_is_not_rounded_away(self, client, acme, cloud):
        await _ceiling(client, acme, _HOUR + _HOUR // 2)
        await cloud.awake(acme, 2 * _HOUR)

        entry = (await client.get(_REFUSED, headers=cloud.gateway)).json()['over'][0]

        assert entry['message'].startswith('acme has used its 1.5 awake VM-hours for ')

    @pytest.mark.parametrize(
        ('seconds', 'shown'), [(0, '0'), (200, '0.06'), (5400, '1.5'), (36_000, '10'), (4_444_444_800, '1234568')]
    )
    def test_hours_are_shown_as_people_write_them(self, seconds, shown):
        assert AwakeAllowance.hours(seconds) == shown

    async def test_a_raised_ceiling_lets_it_wake_again(self, client, acme, cloud):
        await _ceiling(client, acme, 2 * _HOUR)
        await cloud.awake(acme, 3 * _HOUR)
        assert (await cloud.refused())['org_ids'] == [acme.org_id]

        await _ceiling(client, acme, 20 * _HOUR)

        assert (await cloud.refused())['org_ids'] == []

    async def test_no_allowance_is_never_refused(self, acme, cloud):
        await cloud.awake(acme, 500 * _HOUR)

        assert (await cloud.refused())['org_ids'] == []

    async def test_a_zero_allowance_refuses_from_the_start(self, client, acme, cloud):
        await _ceiling(client, acme, 0)

        assert (await cloud.refused())['org_ids'] == [acme.org_id]

    async def test_last_months_refusal_does_not_carry_over(self, acme, cloud):
        async with shared_plane() as session:
            await session.execute(
                text("INSERT INTO org_vm_quotas (org_id, exhausted_month, updated_at) VALUES (:o, '2000-01', now())"),
                {'o': acme.org_id},
            )
            await session.commit()

        assert (await cloud.refused())['org_ids'] == []

    async def test_only_the_gateway_may_ask(self, client, acme):
        assert (await client.get(_REFUSED)).status_code == 401
        assert (await client.get(_REFUSED, headers=acme.admin)).status_code in (401, 403)


class TestWarningTheAdmins:
    async def test_each_admin_is_told_once_at_80_and_once_at_100(self, client, acme, cloud):
        await _ceiling(client, acme, 10 * _HOUR)
        await cloud.awake(acme, 8 * _HOUR)
        await cloud.awake(acme, 1 * _HOUR)
        assert await cloud.told(acme) == [(acme.admin_id, f'awake_allowance:{_month()}:80')]

        await cloud.awake(acme, 1 * _HOUR)
        await cloud.awake(acme, 1 * _HOUR)

        assert await cloud.told(acme) == [
            (acme.admin_id, f'awake_allowance:{_month()}:100'),
            (acme.admin_id, f'awake_allowance:{_month()}:80'),
        ]

    async def test_members_who_are_not_admins_are_not_told(self, client, acme, cloud):
        member, _ = await acme.person('ada@acme.com')
        await _ceiling(client, acme, _HOUR)
        await cloud.awake(acme, _HOUR)

        assert [user for user, _ in await cloud.told(acme)] == [acme.admin_id]
        assert member != acme.admin_id


class TestTheOrganisationsOwnAllowance:
    async def test_an_admin_lowers_it_under_the_ceiling(self, client, acme, cloud):
        await _ceiling(client, acme, 10 * _HOUR)
        response = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-quota/own',
            json={'own_awake_vm_seconds_per_month': 2 * _HOUR},
            headers=acme.admin,
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert (body['awake_vm_seconds_per_month'], body['own_awake_vm_seconds_per_month']) == (10 * _HOUR, 2 * _HOUR)
        assert body['effective_vm_seconds_per_month'] == 2 * _HOUR

        await cloud.awake(acme, 2 * _HOUR)

        assert (await cloud.refused())['org_ids'] == [acme.org_id]

    async def test_above_the_ceiling_is_refused(self, client, acme):
        await _ceiling(client, acme, 10 * _HOUR)

        response = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-quota/own',
            json={'own_awake_vm_seconds_per_month': 11 * _HOUR},
            headers=acme.admin,
        )

        assert response.status_code == 422, response.text
        assert str(10 * _HOUR) in response.text

    async def test_a_member_may_not_set_it(self, client, acme):
        _, member = await acme.person('ada@acme.com')

        response = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-quota/own', json={'own_awake_vm_seconds_per_month': 1}, headers=member
        )

        assert response.status_code in (403, 404), response.text

    async def test_a_new_ceiling_keeps_the_organisations_own(self, client, acme):
        await _ceiling(client, acme, 10 * _HOUR)
        await client.put(
            f'/portal/orgs/{acme.org_id}/vm-quota/own',
            json={'own_awake_vm_seconds_per_month': 3 * _HOUR},
            headers=acme.admin,
        )

        body = await _ceiling(client, acme, 20 * _HOUR)

        assert (body['own_awake_vm_seconds_per_month'], body['effective_vm_seconds_per_month']) == (
            3 * _HOUR,
            3 * _HOUR,
        )

    async def test_its_own_applies_with_no_ceiling(self, client, acme, cloud):
        await client.put(
            f'/portal/orgs/{acme.org_id}/vm-quota/own',
            json={'own_awake_vm_seconds_per_month': _HOUR},
            headers=acme.admin,
        )
        await cloud.awake(acme, _HOUR)

        assert (await cloud.refused())['org_ids'] == [acme.org_id]


class TestTheServersDefault:
    async def test_it_applies_to_an_organisation_without_a_ceiling_at_once(self, client, acme, cloud):
        await cloud.awake(acme, 5 * _HOUR)
        await make_super_admin(acme.admin_id)

        response = await client.put(
            '/portal/awake-allowance', json={'awake_vm_seconds_per_month': 4 * _HOUR}, headers=acme.admin
        )

        assert response.status_code == 200, response.text
        assert response.json()['awake_vm_seconds_per_month'] == 4 * _HOUR
        assert (await cloud.refused())['org_ids'] == [acme.org_id]

    async def test_a_ceiling_of_its_own_wins_over_it(self, client, acme, cloud):
        await _ceiling(client, acme, 10 * _HOUR)
        await client.put('/portal/awake-allowance', json={'awake_vm_seconds_per_month': _HOUR}, headers=acme.admin)
        await cloud.awake(acme, 5 * _HOUR)

        assert (await cloud.refused())['org_ids'] == []

    async def test_only_a_super_admin_sets_it(self, client, acme):
        response = await client.put(
            '/portal/awake-allowance', json={'awake_vm_seconds_per_month': 1}, headers=acme.admin
        )

        assert response.status_code == 403, response.text
