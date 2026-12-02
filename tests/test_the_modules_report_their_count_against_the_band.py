"""Each paid module reports its count of people against its licence band; the super admin sees it.

The modules count their own actives and enforce their own band
(docs/licence-file.md, "The band"). igni server keeps each module's last
report — the count, the band, who sent it and when — and shows it beside
the band. A module that has not reported is absent, never a made-up zero.
"""

from __future__ import annotations

from sqlalchemy import text

from app.db.sql.models.registered_client import REVOKED
from tests.cloud_world import CloudOrg, platform, shared_plane, token_for
from tests.conftest import auth_header, create_user, make_token
from tests.registered_service import RegisteredService

_REPORT = '/platform/licence/seats'
_SEATS = '/portal/licence/seats'


def _count(module: str, people: int, **more: object) -> dict[str, object]:
    return {'module': module, 'people': people, 'band': 100, **more}


async def _module(client, name: str = 'CodeIndex') -> tuple[RegisteredService, dict[str, str]]:
    """A paid module's own service token, as CodeIndex and Artifacts call igni with."""
    acme = await CloudOrg(client, slug=f'acme-{name.lower()}').create()
    module = RegisteredService(kind='service', name=name)
    await module.approve(in_orgs=(acme.org_id,))
    return module, await token_for(client, module, organisation=acme.org_id)


async def _super_admin(db) -> dict[str, str]:
    user = await create_user(db, email='owner@example.com', is_super_admin=True)
    return auth_header(make_token(str(user.user_id)))


async def test_a_module_reports_and_the_super_admin_sees_it(client, db) -> None:
    module, headers = await _module(client)
    admin = await _super_admin(db)

    stored = await client.put(
        _REPORT, json=_count('codeindex', 128, over_band=True, grace_ends='2026-12-31T00:00:00Z'), headers=headers
    )
    seen = (await client.get(_SEATS, headers=admin)).json()['modules']

    assert stored.status_code == 200, stored.text
    assert [(m['module'], m['people'], m['band'], m['over_band']) for m in seen] == [('codeindex', 128, 100, True)]
    assert seen[0]['client_id'] == module.client_id
    assert seen[0]['reported_at'] is not None
    assert seen[0]['grace_ends'].startswith('2026-12-31')


async def test_the_last_report_wins_and_a_repeat_changes_nothing(client, db) -> None:
    _, headers = await _module(client)
    admin = await _super_admin(db)

    await client.put(_REPORT, json=_count('codeindex', 40), headers=headers)
    await client.put(_REPORT, json=_count('codeindex', 41, term_start='2026-01-01'), headers=headers)
    await client.put(_REPORT, json=_count('codeindex', 41, term_start='2026-01-01'), headers=headers)
    seen = (await client.get(_SEATS, headers=admin)).json()['modules']

    assert [(m['module'], m['people'], m['term_start']) for m in seen] == [('codeindex', 41, '2026-01-01')]


async def test_a_module_that_has_not_reported_is_absent(client, db) -> None:
    _, headers = await _module(client)
    gateway = await platform(client)
    admin = await _super_admin(db)

    await client.put(_REPORT, json=_count('fleet', 7, band=None), headers=gateway)
    await client.put(_REPORT, json=_count('codeindex', 3), headers=headers)
    seen = (await client.get(_SEATS, headers=admin)).json()['modules']

    assert [(m['module'], m['people'], m['band']) for m in seen] == [('codeindex', 3, 100), ('fleet', 7, None)]


async def test_fleet_reports_only_with_a_platform_token(client) -> None:
    _, service = await _module(client)
    gateway = await platform(client)

    assert (await client.put(_REPORT, json=_count('fleet', 1), headers=service)).status_code == 403
    assert (await client.put(_REPORT, json=_count('fleet', 1), headers=gateway)).status_code == 200


async def test_the_gateway_does_not_report_for_a_module(client) -> None:
    gateway = await platform(client)

    assert (await client.put(_REPORT, json=_count('codeindex', 1), headers=gateway)).status_code == 403
    assert (await client.put(_REPORT, json=_count('artifacts', 1), headers=gateway)).status_code == 403


async def test_no_token_and_a_revoked_client_are_refused(client) -> None:
    module, headers = await _module(client)

    assert (await client.put(_REPORT, json=_count('codeindex', 1))).status_code == 401
    async with shared_plane() as session:
        await session.execute(
            text('UPDATE registered_clients SET state = :s WHERE client_id = :c'), {'s': REVOKED, 'c': module.client_id}
        )
        await session.commit()
    assert (await client.put(_REPORT, json=_count('codeindex', 1), headers=headers)).status_code == 401


async def test_a_person_cannot_report(client) -> None:
    acme = await CloudOrg(client).create()

    assert (await client.put(_REPORT, json=_count('codeindex', 1), headers=acme.admin)).status_code == 401


async def test_only_banded_modules_and_real_counts_are_taken(client) -> None:
    _, headers = await _module(client)

    for body in (
        _count('factory', 1),
        _count('autopilot', 1),
        _count('codeindex', -1),
        _count('codeindex', 1, band=-5),
    ):
        assert (await client.put(_REPORT, json=body, headers=headers)).status_code == 422, body


async def test_only_a_super_admin_reads_the_counts(client) -> None:
    acme = await CloudOrg(client).create()

    assert (await client.get(_SEATS, headers=acme.admin)).status_code == 403
    assert (await client.get(_SEATS)).status_code == 401
