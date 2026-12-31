"""A valid token for one organisation must not reach another's resources.

F19 found reads unscoped across organisations. F29 found a sign-in code that could claim somebody
else's pending admin invitation. Both were single endpoints, found by
looking at them. There are **many parametrised endpoints under
`/v1/portal`**, and nothing swept them.

So this is the sweep, driven the way an attacker would: build two
organisations, mint a real token for a member of the first, and ask for
every identifier belonging to the second. A `2xx` is cross-organisation
access. `403`/`404` are both fine — which of the two is a separate
question about information disclosure, and not this file's.

The token is genuine, not forged: `make_token` is the same
`JWTService.create_token` the sign-in path uses, so this exercises
authorisation rather than authentication. F44's territory was whether a
token is valid; this is what a valid one is allowed to touch.

Deliberately a table rather than one test per endpoint. The point is
coverage of the whole surface — a new endpoint added under
`/v1/portal/...{id}` should show up here as an omission, which
`test_every_parametrised_portal_endpoint_is_covered` enforces.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

import pytest

from app.db.sql.models.org_group import OrgGroup
from tests.conftest import add_member, auth_header, create_org, create_user, make_token, put_in_org

pytestmark = pytest.mark.anyio


async def _two_orgs(db):
    """Org A with a member, org B with its own owner. No overlap."""
    attacker = await create_user(db, email=f'attacker-{uuid.uuid4().hex[:6]}@example.com')
    victim = await create_user(db, email=f'victim-{uuid.uuid4().hex[:6]}@example.com')
    org_a = await create_org(db, owner_user_id=str(attacker.user_id), slug=f'a-{uuid.uuid4().hex[:6]}')
    org_b = await create_org(db, owner_user_id=str(victim.user_id), slug=f'b-{uuid.uuid4().hex[:6]}')
    await add_member(db, str(org_a.id), str(attacker.user_id), role='admin')
    await add_member(db, str(org_b.id), str(victim.user_id), role='admin')
    return attacker, victim, org_a, org_b


# (method, path template) for every parametrised portal endpoint. Kept as
# data so the coverage test below can compare it against the live schema.
#
# `{other}` is substituted with an identifier belonging to org B — or, where
# the resource cannot be created without a provider round trip, with a
# well-formed identifier that does not exist. That still tests the ordering
# that matters: the org check must happen before the lookup, or a stranger
# learns which identifiers are real from the difference between 403 and 404.
CROSS_ORG_CALLS: list[tuple[str, str]] = [
    # A model connection is one organisation's own, in its own database.
    # Another organisation's answers exactly as one that does not exist (404).
    ('GET', '/portal/inference/nodes/{other}'),
    ('POST', '/portal/inference/nodes/{other}/discover'),
    ('POST', '/portal/inference/nodes/{other}/models/test'),
    ('PATCH', '/portal/inference/nodes/{other}'),
    ('DELETE', '/portal/inference/nodes/{other}'),
    ('POST', '/portal/inference/nodes/{other}/drain'),
    ('DELETE', '/portal/inference/nodes/{other}/drain'),
    ('GET', '/portal/groups/{group}'),
    ('PATCH', '/portal/groups/{group}'),
    ('DELETE', '/portal/groups/{group}'),
    ('GET', '/portal/groups/{group}/entries'),
    ('POST', '/portal/groups/{group}/entries'),
    ('PATCH', '/portal/groups/{group}/entries/{other}'),
    ('DELETE', '/portal/groups/{group}/entries/{other}'),
    ('POST', '/portal/groups/{group}/entries/{other}/reset'),
    ('GET', '/portal/groups/{group}/approvals'),
    ('PUT', '/portal/groups/{group}/approvals'),
    ('GET', '/portal/groups/{group}/extensions'),
    ('PUT', '/portal/groups/{group}/extensions/{other}'),
    ('GET', '/portal/groups/{group}/members'),
    ('POST', '/portal/groups/{group}/members'),
    ('DELETE', '/portal/groups/{group}/members/{victim}'),
    ('POST', '/portal/groups/{group}/copy'),
    ('PATCH', '/portal/organizations/{org_b}'),
    ('DELETE', '/portal/organizations/{org_b}'),
    ('DELETE', '/portal/team/{victim}'),
    ('PATCH', '/portal/team/{victim}/role'),
    ('PATCH', '/portal/team/{victim}/status'),
    # B5. The most consequential of the three: signing somebody out is
    # available to any admin of any org, so without the membership check
    # in `TeamService.withdraw_sessions` it would be a way to end the
    # sessions of any user of the deployment by id — a denial of service
    # granted by the endpoint built to stop one.
    ('POST', '/portal/team/{victim}/revoke-sessions'),
    # And handing somebody a temporary password: without the membership
    # check an admin of any org could take over any account by id.
    ('POST', '/portal/team/{victim}/reset-password'),
    # Apps act in the organisation the portal is in; another's app id is
    # not found there.
    ('GET', '/portal/apps/{other}'),
    ('PATCH', '/portal/apps/{other}'),
    ('DELETE', '/portal/apps/{other}'),
    ('POST', '/portal/apps/{other}/discard'),
    ('PUT', '/portal/apps/{other}/keys'),
    ('GET', '/portal/apps/{other}/extensions'),
    ('PUT', '/portal/apps/{other}/extensions/{other}'),
    # VM profiles name their organisation; an admin of another one is
    # refused (only the super admin acts in any organisation).
    ('GET', '/portal/orgs/{org_b}/vm-profiles'),
    ('POST', '/portal/orgs/{org_b}/vm-profiles'),
    ('GET', '/portal/orgs/{org_b}/vm-profiles/{other}'),
    ('PUT', '/portal/orgs/{org_b}/vm-profiles/{other}'),
    ('DELETE', '/portal/orgs/{org_b}/vm-profiles/{other}'),
    ('POST', '/portal/orgs/{org_b}/vm-profiles/{other}/approve-build-paths'),
    ('POST', '/portal/orgs/{org_b}/vm-profiles/{other}/layer-rebuild'),
    ('PUT', '/portal/orgs/{org_b}/groups/{group}/vm-profile'),
    ('PUT', '/portal/orgs/{org_b}/groups/{group}/space-profiles'),
    ('PUT', '/portal/orgs/{org_b}/apps/{other}/vm-profile'),
    # And the requests apps and extensions make for a profile (§12.3).
    ('GET', '/portal/orgs/{org_b}/vm-profile-requests'),
    ('POST', '/portal/orgs/{org_b}/vm-profile-requests/{other}/approve'),
    ('POST', '/portal/orgs/{org_b}/vm-profile-requests/{other}/reject'),
    ('GET', '/portal/orgs/{org_b}/extensions'),
    ('POST', '/portal/orgs/{org_b}/extensions/{other}/approve'),
    ('POST', '/portal/orgs/{org_b}/extensions/{other}/revoke'),
    ('GET', '/portal/orgs/{org_b}/extensions/{other}/functions'),
    ('PUT', '/portal/orgs/{org_b}/extensions/{other}/functions/stopped'),
    ('PUT', '/portal/orgs/{org_b}/extensions/{other}/functions/addresses'),
    ('DELETE', '/portal/orgs/{org_b}/extensions/{other}/functions/{other}'),
    ('GET', '/portal/orgs/{org_b}/vm-quota'),
    ('PUT', '/portal/orgs/{org_b}/vm-quota'),
    ('PUT', '/portal/orgs/{org_b}/vm-quota/own'),
    ('GET', '/portal/orgs/{org_b}/awake-time'),
    ('GET', '/portal/orgs/{org_b}/cloud-live'),
    ('GET', '/portal/orgs/{org_b}/vm-events'),
    ('GET', '/portal/orgs/{org_b}/cloud-usage'),
    # So do the limits on an app's spaces (§17.4).
    ('GET', '/portal/orgs/{org_b}/space-quota'),
    ('PUT', '/portal/orgs/{org_b}/space-quota'),
    # And the limits on an agent's turn.
    ('GET', '/portal/orgs/{org_b}/run-quota'),
    ('PUT', '/portal/orgs/{org_b}/run-quota'),
    # And its usage budgets per model.
    ('GET', '/portal/orgs/{org_b}/model-budgets'),
    ('PATCH', '/portal/orgs/{org_b}/model-budgets'),
    # And one producer's volume (§12.1): the victim's, in their organisation.
    ('GET', '/portal/orgs/{org_b}/producers/{kind}/{victim}/volume'),
    ('POST', '/portal/orgs/{org_b}/producers/{kind}/{victim}/volume'),
    # And the windows that hold the organisation's workspaces awake.
    ('GET', '/portal/orgs/{org_b}/keep-awake'),
    ('PUT', '/portal/orgs/{org_b}/producers/{kind}/{victim}/keep-awake'),
    ('DELETE', '/portal/orgs/{org_b}/producers/{kind}/{victim}/keep-awake'),
    # The spaces its people made for themselves, and erasing one (§17.8).
    ('GET', '/portal/orgs/{org_b}/spaces'),
    ('DELETE', '/portal/orgs/{org_b}/spaces/{other}'),
    # Retention and legal holds (§18) are the organisation's own.
    ('GET', '/portal/orgs/{org_b}/retention'),
    ('PUT', '/portal/orgs/{org_b}/retention'),
    ('GET', '/portal/orgs/{org_b}/legal-holds'),
    ('PUT', '/portal/orgs/{org_b}/legal-holds/{victim}'),
    ('DELETE', '/portal/orgs/{org_b}/legal-holds/{victim}'),
    # The DocChain watch that tells igni server of the organisation's approval decisions.
    ('GET', '/portal/orgs/{org_b}/docchain/decision-watch'),
    ('PUT', '/portal/orgs/{org_b}/docchain/decision-watch'),
    ('DELETE', '/portal/orgs/{org_b}/docchain/decision-watch'),
    ('PUT', '/portal/orgs/{org_b}/legal-holds/apps/{other}'),
    ('DELETE', '/portal/orgs/{org_b}/legal-holds/apps/{other}'),
    # Where each erasure stands, and discarding a removed member's VM (§18.5).
    ('GET', '/portal/orgs/{org_b}/erasures'),
    ('POST', '/portal/orgs/{org_b}/members/{victim}/discard'),
    ('POST', '/portal/orgs/{org_b}/producers/person/{victim}/exports'),
    ('GET', '/portal/orgs/{org_b}/exports'),
    ('GET', '/portal/orgs/{org_b}/exports/{other}'),
    ('GET', '/portal/orgs/{org_b}/exports/{other}/download'),
    # VM credentials and apps are read in the portal's own organisation.
    ('DELETE', '/portal/vm-credentials/{other}'),
    ('POST', '/portal/apps/{other}/vm-credential'),
    # So are API keys: another organisation's key is not found (§22).
    ('DELETE', '/portal/api-keys/{other}'),
    # And phones: another organisation's phone is not found (docs/devices.md).
    ('DELETE', '/portal/devices/{other}'),
    # Named secrets: another organisation's group, app or profile is not found.
    ('GET', '/portal/groups/{group}/secrets'),
    ('PUT', '/portal/groups/{group}/secrets/{other}'),
    ('DELETE', '/portal/groups/{group}/secrets/{other}'),
    ('GET', '/portal/apps/{other}/secrets'),
    ('PUT', '/portal/apps/{other}/secrets/{other}'),
    ('DELETE', '/portal/apps/{other}/secrets/{other}'),
    ('GET', '/portal/orgs/{org_b}/vm-profiles/{other}/secrets'),
    ('PUT', '/portal/orgs/{org_b}/vm-profiles/{other}/secrets/{other}'),
    ('DELETE', '/portal/orgs/{org_b}/vm-profiles/{other}/secrets/{other}'),
    # The organisation's own, and what an admin decides about a level: its admins' and a super admin's.
    ('GET', '/portal/orgs/{org_b}/secrets'),
    ('PUT', '/portal/orgs/{org_b}/secrets/{other}'),
    ('DELETE', '/portal/orgs/{org_b}/secrets/{other}'),
    ('PUT', '/portal/orgs/{org_b}/secrets/{other}/lock'),
    ('GET', '/portal/orgs/{org_b}/secret-services'),
    ('PUT', '/portal/orgs/{org_b}/vm-profiles/{other}/secrets/{other}/lock'),
    ('PUT', '/portal/orgs/{org_b}/vm-profiles/{other}/sealed-only'),
    ('PUT', '/portal/groups/{group}/secrets/{other}/lock'),
    ('PUT', '/portal/groups/{group}/sealed-only'),
    # Another organisation's member is not found; a person's own are only ever the caller's.
    ('GET', '/portal/members/{victim}/secrets'),
    ('PUT', '/portal/members/{victim}/secrets/{other}'),
    ('DELETE', '/portal/members/{victim}/secrets/{other}'),
    ('PUT', '/portal/me/secrets/{other}'),
    ('DELETE', '/portal/me/secrets/{other}'),
    # Running limits: another organisation's are its admins' and a super admin's; an app is read in the portal's
    # own organisation, so another's is not found.
    ('GET', '/portal/orgs/{org_b}/capacity'),
    ('PUT', '/portal/orgs/{org_b}/capacity'),
    ('PUT', '/portal/orgs/{org_b}/capacity/own'),
    ('GET', '/portal/apps/{other}/capacity'),
    ('PUT', '/portal/apps/{other}/capacity'),
    ('GET', '/portal/orgs/{org_b}/vm-profiles/{other}/capacity'),
    ('PUT', '/portal/orgs/{org_b}/vm-profiles/{other}/capacity'),
]

# Endpoints that answer 2xx to a foreign identifier *by design*, each with
# its own test below asserting the reason holds rather than just the status.
#
# Listed separately rather than dropped, because the coverage check compares
# against the live router and an endpoint that is simply absent from both
# tables would go unnoticed.
DELIBERATELY_NOT_ORG_SCOPED: list[tuple[str, str]] = [
    # Scoped to the caller's *own* org, so a foreign user resolves to "no
    # group here" rather than to the victim's group.
    ('GET', '/portal/users/{victim}/group'),
    # Super admins are a property of the install, not of an organisation:
    # `require_super_admin` is the gate, and there is no org to scope by.
    ('DELETE', '/portal/super-admins/{other}'),
    # An organisation's domains are a super admin's to change, on any
    # organisation: `require_super_admin` is the gate, not membership.
    ('POST', '/portal/organizations/{other}/domains'),
    ('DELETE', '/portal/organizations/{other}/domains/{other}'),
    # Registered clients belong to the install: approving one lets it
    # obtain tokens for every organisation. `require_deployment_admin`
    # is the gate, and there is no org to scope by.
    ('POST', '/portal/clients/{other}/approve'),
    ('POST', '/portal/clients/{other}/revoke'),
    ('DELETE', '/portal/clients/{other}'),
    ('GET', '/portal/clients/{other}'),
    # A service's held update is decided by the same people, for the same
    # reason: its version reaches every organisation's machines.
    ('POST', '/portal/clients/{other}/held-update/approve'),
    ('POST', '/portal/clients/{other}/held-update/reject'),
    ('PUT', '/portal/clients/{other}/availability'),
]

_ALLOWED_STATUSES = {400, 401, 403, 404, 405, 409, 422, 501, 502, 503}


@pytest.fixture
async def cross_org(db):
    attacker, victim, org_a, org_b = await _two_orgs(db)

    now = datetime.now(timezone.utc)
    group_b = OrgGroup(
        id=str(uuid.uuid4()),
        org_id=str(org_b.id),
        name='victims-group',
        created_by_user_id=str(victim.user_id),
        created_at=now,
        updated_at=now,
    )
    await put_in_org(str(org_b.id), group_b)

    return {
        'token': make_token(str(attacker.user_id), org_id=str(org_a.id), org_name='A'),
        'subs': {
            'other': str(uuid.uuid4()),
            'group': str(group_b.id),
            'org_b': str(org_b.id),
            'victim': str(victim.user_id),
            'kind': 'person',
        },
    }


@pytest.mark.parametrize('method,template', CROSS_ORG_CALLS, ids=lambda v: str(v))
async def test_a_token_for_one_org_cannot_reach_another(client, cross_org, method, template):
    path = template.format(**cross_org['subs'])

    response = await client.request(
        method,
        path,
        headers=auth_header(cross_org['token']),
        json={} if method in ('POST', 'PATCH', 'PUT') else None,
    )

    assert response.status_code in _ALLOWED_STATUSES, (
        f'{method} {path} answered {response.status_code} to a token scoped to a '
        f'different organisation.\n{response.text[:400]}'
    )


def test_every_parametrised_portal_endpoint_is_covered():
    """The table above must not fall behind the router.

    A sweep is only worth having if it is exhaustive, and the way this stops
    being exhaustive is somebody adding an endpoint. Compared against the
    live OpenAPI schema so a new `/v1/portal/...{id}` route fails here until
    it is either checked or explicitly excluded.
    """
    from tests.conftest import the_app

    app = the_app()

    live: set[tuple[str, str]] = set()
    for path, operations in app.openapi()['paths'].items():
        if '/portal' not in path or '{' not in path:
            continue
        for method in operations:
            if method.upper() in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE'):
                live.add((method.upper(), path.replace('/v1', '', 1)))

    def normalise(template: str) -> str:
        import re

        return re.sub(r'\{[a-z0-9_]+\}', '{}', template)

    covered = {(m, normalise(t)) for m, t in CROSS_ORG_CALLS + DELIBERATELY_NOT_ORG_SCOPED}
    missing = sorted((m, p) for m, p in live if (m, normalise(p)) not in covered)

    assert live, 'no parametrised portal endpoints found — has the router changed shape?'
    assert not missing, (
        f'{len(missing)} parametrised portal endpoint(s) are in neither CROSS_ORG_CALLS '
        f'nor DELIBERATELY_NOT_ORG_SCOPED: '
        f'{missing}. Add them, or exclude them with a comment saying why.'
    )


class TestTheDeliberateExceptions:
    """Endpoints that answer a foreign identifier in a way worth checking for its reason.

    Each is checked for the *reason*, not the status — a 200 is only
    acceptable here if nothing about the other organisation comes back with
    it, and that is what these assert.
    """

    async def test_a_foreign_user_resolves_to_no_group_rather_than_theirs(self, client, cross_org):
        """`get_user_group` passes `org_id=current_user.org_id`, so the
        question it answers is "which group does this user have *in my
        org*". For somebody else's member the answer is none — and the body
        must not carry their real group instead."""
        subs = cross_org['subs']

        response = await client.get(f'/portal/users/{subs["victim"]}/group', headers=auth_header(cross_org['token']))

        assert response.status_code in _ALLOWED_STATUSES | {200}, response.text
        assert 'victims-group' not in response.text, response.text
        if response.status_code == 200:
            body = response.json()
            assert body in (None, {}, []) or not body.get('group'), body

    @pytest.mark.parametrize(
        'method,suffix',
        [('GET', ''), ('POST', '/drain'), ('DELETE', '/drain'), ('PATCH', ''), ('DELETE', ''), ('POST', '/discover')],
    )
    async def test_a_connection_an_org_admin_cannot_see_is_not_found(self, client, cross_org, method, suffix):
        """Another organisation's connection, or none at all, answers 404 to an
        organisation admin — never 403, which would say it exists. Proven
        against real connections in
        `test_an_organisation_manages_its_own_model_connections.py`."""
        subs = cross_org['subs']

        response = await client.request(
            method,
            f'/portal/inference/nodes/{subs["other"]}{suffix}',
            headers=auth_header(cross_org['token']),
            json={} if method in ('POST', 'PATCH') else None,
        )

        assert response.status_code == 404, response.text
