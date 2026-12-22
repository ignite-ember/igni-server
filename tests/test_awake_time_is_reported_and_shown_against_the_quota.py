"""Awake VM time: the Fleet gateway reports it per interval, igni server counts each interval once per
organisation and day, and an organisation's admins see the month against its quota.

Enforced: once the month's allowance is used up the gateway refuses new wakes (`enforced` is true).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from app.api.base_v1.schema.awake_time import AwakeTimeReportBody
from app.db.sql.awake_time import AwakeTimeDB
from app.services.cloud.awake_time import AwakeTime
from app.services.cloud.awake_time_errors import AwakeReportInvalid
from tests.cloud_world import CloudOrg, make_super_admin, platform, shared_plane, token_for
from tests.registered_service import RegisteredService

_REPORT = '/platform/awake-time'


def _aligned(minutes_ago: int) -> datetime:
    """A five-minute boundary at least `minutes_ago` minutes back, kept within today when it can be."""
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    moment = now - timedelta(minutes=minutes_ago)
    return moment - timedelta(minutes=moment.minute % 5)


def _report(start: datetime, seconds: dict[str, int], *, minutes: int = 5) -> dict[str, object]:
    return {
        'interval_start': start.isoformat(),
        'interval_end': (start + timedelta(minutes=minutes)).isoformat(),
        'orgs': [{'org_id': org, 'awake_vm_seconds': value} for org, value in seconds.items()],
    }


def _awake(client, org: CloudOrg, **params: str):
    return client.get(f'/portal/orgs/{org.org_id}/awake-time', params=params, headers=org.admin)


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


async def test_a_reported_interval_is_added_to_the_month_and_today(client, acme, gateway) -> None:
    start = _aligned(15)

    sent = await client.post(_REPORT, json=_report(start, {acme.org_id: 600}), headers=gateway)
    shown = (await _awake(client, acme)).json()

    assert sent.status_code == 200, sent.text
    assert sent.json()['recorded'] is True
    assert shown['used_vm_seconds'] == 600
    assert shown['today_vm_seconds'] == (600 if start.date() == datetime.now(timezone.utc).date() else 0)
    assert shown['month'] == datetime.now(timezone.utc).strftime('%Y-%m')
    assert shown['enforced'] is True
    assert shown['reported_at'] is not None


async def test_the_same_interval_sent_twice_counts_once(client, acme, gateway) -> None:
    body = _report(_aligned(15), {acme.org_id: 600})

    first = (await client.post(_REPORT, json=body, headers=gateway)).json()
    again = (await client.post(_REPORT, json=body, headers=gateway)).json()

    assert (first['recorded'], again['recorded']) == (True, False)
    assert (await _awake(client, acme)).json()['used_vm_seconds'] == 600


async def test_consecutive_intervals_add_up(client, acme, gateway) -> None:
    start = _aligned(30)

    for n in range(3):
        await client.post(_REPORT, json=_report(start + timedelta(minutes=5 * n), {acme.org_id: 100}), headers=gateway)

    assert (await _awake(client, acme)).json()['used_vm_seconds'] == 300


async def test_an_overlapping_interval_with_other_bounds_is_refused(client, acme, gateway) -> None:
    start = _aligned(30)
    await client.post(_REPORT, json=_report(start, {acme.org_id: 100}, minutes=10), headers=gateway)

    shifted = await client.post(
        _REPORT, json=_report(start + timedelta(minutes=5), {acme.org_id: 100}), headers=gateway
    )
    longer = await client.post(_REPORT, json=_report(start, {acme.org_id: 100}, minutes=15), headers=gateway)

    assert (shifted.status_code, longer.status_code) == (409, 409)
    assert (await _awake(client, acme)).json()['used_vm_seconds'] == 100


async def test_two_gateways_count_their_own_intervals(client, acme, gateway) -> None:
    other = RegisteredService(kind='platform', name='Second gateway', base_url='https://gw2.example.com')
    await other.approve()
    second = await token_for(client, other)
    body = _report(_aligned(15), {acme.org_id: 50})

    await client.post(_REPORT, json=body, headers=gateway)
    again = (await client.post(_REPORT, json=body, headers=second)).json()

    assert again['recorded'] is True
    assert (await _awake(client, acme)).json()['used_vm_seconds'] == 100


async def test_each_organisation_gets_its_own_and_an_unknown_one_is_skipped(client, acme, gateway) -> None:
    globex = await CloudOrg(client, slug='globex').create()

    ack = (
        await client.post(
            _REPORT, json=_report(_aligned(15), {acme.org_id: 70, globex.org_id: 30, 'gone': 5}), headers=gateway
        )
    ).json()

    assert ack['skipped_org_ids'] == ['gone']
    assert (await _awake(client, acme)).json()['used_vm_seconds'] == 70
    assert (await _awake(client, globex)).json()['used_vm_seconds'] == 30


async def test_the_quota_is_shown_beside_the_time_and_null_is_unlimited(client, acme, gateway) -> None:
    before = (await _awake(client, acme)).json()
    await make_super_admin(acme.admin_id)
    await client.put(
        f'/portal/orgs/{acme.org_id}/vm-quota', json={'awake_vm_seconds_per_month': 36000}, headers=acme.admin
    )

    after = (await _awake(client, acme)).json()

    assert (before['allowance_vm_seconds'], before['used_vm_seconds'], before['reported_at']) == (None, 0, None)
    assert after['allowance_vm_seconds'] == 36000


@pytest.mark.parametrize(
    'shape',
    ['backwards', 'over_an_hour', 'across_midnight', 'future', 'too_old', 'no_zone', 'negative', 'twice'],
)
async def test_an_interval_that_cannot_be_counted_is_refused(client, acme, gateway, shape) -> None:
    now = datetime.now(timezone.utc)
    midnight = datetime.combine(now.date(), datetime.min.time(), timezone.utc)
    start, end = _aligned(15), _aligned(10)
    orgs = [{'org_id': acme.org_id, 'awake_vm_seconds': 1}]
    if shape == 'backwards':
        start, end = end, start
    elif shape == 'over_an_hour':
        start, end = end - timedelta(minutes=65), end
    elif shape == 'across_midnight':
        start, end = midnight - timedelta(minutes=5), midnight + timedelta(minutes=5)
    elif shape == 'future':
        start, end = now + timedelta(minutes=10), now + timedelta(minutes=15)
    elif shape == 'too_old':
        start, end = now - timedelta(days=36), now - timedelta(days=36) + timedelta(minutes=5)
    elif shape == 'negative':
        orgs = [{'org_id': acme.org_id, 'awake_vm_seconds': -1}]
    elif shape == 'twice':
        orgs = orgs * 2
    body: dict[str, object] = {'interval_start': start.isoformat(), 'interval_end': end.isoformat(), 'orgs': orgs}
    if shape == 'no_zone':
        body['interval_start'] = start.replace(tzinfo=None).isoformat()
        body['interval_end'] = end.replace(tzinfo=None).isoformat()

    response = await client.post(_REPORT, json=body, headers=gateway)

    assert response.status_code == 422, response.text
    assert (await _awake(client, acme)).json()['used_vm_seconds'] == 0


async def test_an_interval_may_end_exactly_at_midnight() -> None:
    midnight = datetime(2026, 12, 2, tzinfo=timezone.utc)
    body = AwakeTimeReportBody(interval_start=midnight - timedelta(minutes=5), interval_end=midnight, orgs=[])

    assert AwakeTime.checked(body, now=midnight + timedelta(minutes=1))[1] == midnight


async def test_only_a_platform_client_reports(client, acme) -> None:
    module = RegisteredService(kind='service', name='CodeIndex')
    await module.approve(in_orgs=(acme.org_id,))
    service = await token_for(client, module, organisation=acme.org_id)
    body = _report(_aligned(15), {acme.org_id: 1})

    assert (await client.post(_REPORT, json=body)).status_code == 401
    assert (await client.post(_REPORT, json=body, headers=service)).status_code == 401
    assert (await client.post(_REPORT, json=body, headers=acme.admin)).status_code == 401


class TestWhoSeesTheMonth:
    async def test_an_admin_sees_their_own_organisation_only(self, client, acme) -> None:
        globex = await CloudOrg(client, slug='globex').create()

        assert (await client.get(f'/portal/orgs/{globex.org_id}/awake-time', headers=acme.admin)).status_code == 403
        assert (await _awake(client, acme)).status_code == 200

    async def test_a_member_is_refused(self, client, acme) -> None:
        _, member = await acme.person('max@acme.com')

        assert (await client.get(f'/portal/orgs/{acme.org_id}/awake-time', headers=member)).status_code == 403

    async def test_a_super_admin_sees_any_organisation(self, client, acme) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        await make_super_admin(acme.admin_id)

        assert (await client.get(f'/portal/orgs/{globex.org_id}/awake-time', headers=acme.admin)).status_code == 200

    async def test_an_unknown_organisation_is_404(self, client, acme) -> None:
        await make_super_admin(acme.admin_id)

        assert (await client.get('/portal/orgs/nope/awake-time', headers=acme.admin)).status_code == 404


class TestTheMonthRollsOver:
    """Days belong to their UTC month: the first of the month starts a new total."""

    async def _two_months(self, org_id: str) -> None:
        db = AwakeTimeDB()
        nov_30 = datetime(2026, 11, 30, 23, 55, tzinfo=timezone.utc)
        dec_1 = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
        await db.record(client_id='gw', start=nov_30, end=dec_1, seconds=[(org_id, 300)])
        await db.record(client_id='gw', start=dec_1, end=dec_1 + timedelta(minutes=5), seconds=[(org_id, 120)])

    async def test_each_month_counts_only_its_own_days(self, client, acme) -> None:
        await self._two_months(acme.org_id)

        november = (await _awake(client, acme, month='2026-11')).json()
        december = (await _awake(client, acme, month='2026-12')).json()

        assert (november['month'], november['used_vm_seconds'], november['today_vm_seconds']) == ('2026-11', 300, 0)
        assert (december['month'], december['used_vm_seconds']) == ('2026-12', 120)

    async def test_the_current_month_and_today_follow_the_date(self, acme) -> None:
        await self._two_months(acme.org_id)
        service = AwakeTime()

        on_nov_30 = await service.month(acme.org_id, month=None, today=date(2026, 11, 30))
        on_dec_1 = await service.month(acme.org_id, month=None, today=date(2026, 12, 1))
        on_dec_2 = await service.month(acme.org_id, month=None, today=date(2026, 12, 2))

        assert (on_nov_30.month, on_nov_30.used_vm_seconds, on_nov_30.today_vm_seconds) == ('2026-11', 300, 300)
        assert (on_dec_1.month, on_dec_1.used_vm_seconds, on_dec_1.today_vm_seconds) == ('2026-12', 120, 120)
        assert (on_dec_2.used_vm_seconds, on_dec_2.today_vm_seconds) == (120, 0)

    async def test_a_month_that_is_not_one_is_refused(self, client, acme) -> None:
        assert (await _awake(client, acme, month='2026-13')).status_code == 422
        assert (await _awake(client, acme, month='december')).status_code == 422
        with pytest.raises(AwakeReportInvalid):
            AwakeTime.month_start('2026-00')


async def test_a_deleted_organisation_takes_its_days_with_it(client, acme, gateway) -> None:
    await client.post(_REPORT, json=_report(_aligned(15), {acme.org_id: 10}), headers=gateway)

    async with shared_plane() as session:
        await session.execute(text('DELETE FROM organizations WHERE id = :o'), {'o': acme.org_id})
        await session.commit()
        left = await session.scalar(text('SELECT count(*) FROM org_awake_days WHERE org_id = :o'), {'o': acme.org_id})

    assert left == 0
