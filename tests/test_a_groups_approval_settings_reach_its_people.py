"""A group's approval settings reach its people's igni (SRV-14, `docs/group-approvals.md`).

An org admin sets a group's tier rules (each with how long its asks wait),
signing tier, DocChain project, whether a run nobody is at waits for a phone,
and approvers with `PUT /v1/portal/groups/{group_id}/approvals`. Each person
in the group gets them in their signed pack as `approvals`, with mode
`ask`, which is what igni-core reads (`ApprovalsPolicy`). A group without
settings leaves the pack as it was; an approver who left is left out; an
erased account is named nowhere; a copied group keeps them.
"""

from __future__ import annotations

import base64
import json

from cryptography.fernet import Fernet
import jwt
import pytest
from sqlalchemy import select, update

from app.api.base_v1.schema.approvals import PackApprovals
from app.config import settings
from app.db.sql.group_person_erasure import GroupPersonErasureDB
from app.db.sql.models.org_group import OrgGroup
from app.db.sql.models.org_group_approver import OrgGroupApprover
from app.db.sql.models.org_membership import OrgMembership
from app.db.sql.subject_access import SubjectAccessDB
from app.db.sql.tenancy import TenantSessions
from tests.cloud_world import CloudOrg, shared_plane
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

NONE = {'tiers': [], 'require_signed_from_tier': None, 'docchain_project': None, 'remote': False, 'approvers': []}
RULES = [
    {'match': 'git_destructive', 'tier': 3},
    {'match': 'Bash(rm *)', 'tier': 2},
    {'match': 'shell_execute', 'tier': 1},
]
#: RULES as the API reads them back: every setting shown, unset ones as null.
RULES_READ = [{**rule, 'ttl_seconds': None} for rule in RULES]
HOUR, DAY = 60 * 60, 24 * 60 * 60


@pytest.fixture(autouse=True)
def _encryption_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _put(client, acme: CloudOrg, group_id: str, body: dict, headers: dict | None = None):
    return await client.put(f'/portal/groups/{group_id}/approvals', json=body, headers=headers or acme.admin)


async def _get(client, acme: CloudOrg, group_id: str) -> dict:
    response = await client.get(f'/portal/groups/{group_id}/approvals', headers=acme.admin)
    assert response.status_code == 200, response.text
    return response.json()


def _segment(token: str, index: int) -> dict:
    raw = token.split('.')[index]
    return dict(json.loads(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4))))


async def _signed_policy(client, session: dict) -> tuple[dict, dict, str]:
    """The pack as served, the policy as signed, and the ETag."""
    response = await client.get('/portal/me/group/pack', headers=session)
    assert response.status_code == 200, response.text
    body = response.json()
    signed = body.pop('signed_pack')
    published = (await client.get('http://test/.well-known/jwks.json')).json()
    key = next(k for k in published['keys'] if k['kid'] == _segment(signed, 0)['kid'])
    claims = jwt.decode(signed, jwt.PyJWK(key), algorithms=['RS256'], options={'verify_aud': False})
    return body, claims['policy'], response.headers['etag']


async def _approver_rows(org_id: str) -> list[OrgGroupApprover]:
    async with TenantSessions().session_scope(org_id) as session:
        return list((await session.execute(select(OrgGroupApprover))).scalars().all())


class TestSettingThem:
    async def test_a_group_has_none_until_an_admin_sets_them(self, client, acme):
        legal = await acme.group('Legal')

        assert await _get(client, acme, legal) == NONE

    async def test_the_admin_sets_and_reads_them(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        ada, _ = await acme.person('ada@acme.com')

        put = await _put(
            client,
            acme,
            legal,
            {'tiers': RULES, 'require_signed_from_tier': 2, 'docchain_project': ' p-1 ', 'approvers': [bob, ada, bob]},
        )

        assert put.status_code == 200, put.text
        expected = {
            'tiers': RULES_READ,
            'require_signed_from_tier': 2,
            'docchain_project': 'p-1',
            'remote': False,
            'approvers': sorted([ada, bob]),
        }
        assert put.json() == expected
        assert await _get(client, acme, legal) == expected

    async def test_all_empty_clears_them(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        await _put(client, acme, legal, {'docchain_project': 'p-1', 'approvers': [bob]})

        cleared = await _put(client, acme, legal, NONE)

        assert cleared.status_code == 200, cleared.text
        assert await _get(client, acme, legal) == NONE
        assert await _approver_rows(acme.org_id) == []

    async def test_an_approver_named_again_keeps_when_they_were_named(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        ada, _ = await acme.person('ada@acme.com')
        await _put(client, acme, legal, {'approvers': [bob]})
        first = {row.user_id: row.added_at for row in await _approver_rows(acme.org_id)}

        await _put(client, acme, legal, {'approvers': [bob, ada]})

        again = {row.user_id: row.added_at for row in await _approver_rows(acme.org_id)}
        assert again[bob] == first[bob]
        assert set(again) == {bob, ada}

    async def test_an_approver_has_to_be_an_active_member(self, client, acme):
        legal = await acme.group('Legal')
        left, _ = await acme.person('left@acme.com')
        async with shared_plane() as db:
            await db.execute(update(OrgMembership).where(OrgMembership.user_id == left).values(status='deactivated'))
            await db.commit()

        for stranger in ('nobody-here', left):
            refused = await _put(client, acme, legal, {'approvers': [acme.admin_id, stranger]})

            assert refused.status_code == 422, refused.text
            assert stranger in refused.json()['detail']
            assert acme.admin_id not in refused.json()['detail']
        assert await _get(client, acme, legal) == NONE

    @pytest.mark.parametrize(
        'body',
        [
            {'tiers': [{'match': 'shell_execute', 'tier': 4}]},
            {'tiers': [{'match': 'shell_execute', 'tier': '2'}]},
            {'tiers': [{'match': 'shell_execute', 'tier': True}]},
            {'tiers': [{'match': 'rm -rf /', 'tier': 1}]},
            {'tiers': [{'match': 'Bash(rm\n)', 'tier': 1}]},
            {'tiers': [{'match': 'shell_execute', 'tier': 1, 'why': 'extra'}]},
            {'require_signed_from_tier': 0},
            {'require_signed_from_tier': 4},
            {'approvers': ['  ']},
            {'docchain_project': 'p' * 201},
            {'mode': 'sandbox'},
            {'tiers': [{'match': 'shell_execute', 'tier': 1, 'ttl_seconds': 59}]},
            {'tiers': [{'match': 'shell_execute', 'tier': 1, 'ttl_seconds': 30 * DAY + 1}]},
            {'tiers': [{'match': 'shell_execute', 'tier': 1, 'ttl_seconds': '3600'}]},
            {'tiers': [{'match': 'shell_execute', 'tier': 1, 'ttl_seconds': 3600.5}]},
            {'tiers': [{'match': 'shell_execute', 'tier': 1, 'ttl_seconds': True}]},
            {'docchain_project': 'p-1', 'remote': 'yes'},
            {'docchain_project': 'p-1', 'remote': 1},
            {'remote': True},
            {'docchain_project': '  ', 'remote': True},
        ],
    )
    async def test_settings_igni_cannot_read_are_refused(self, client, acme, body):
        legal = await acme.group('Legal')

        refused = await _put(client, acme, legal, body)

        assert refused.status_code == 422, refused.text
        assert await _get(client, acme, legal) == NONE

    async def test_only_an_admin_reads_or_sets_them(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)

        assert (await client.get(f'/portal/groups/{legal}/approvals', headers=session)).status_code == 403
        assert (await _put(client, acme, legal, {'docchain_project': 'p-1'}, headers=session)).status_code == 403

    async def test_a_group_that_is_not_there_is_not_found(self, client, acme):
        assert (await client.get('/portal/groups/no-such-group/approvals', headers=acme.admin)).status_code == 404
        assert (await _put(client, acme, 'no-such-group', {'docchain_project': 'p-1'})).status_code == 404

    async def test_the_default_group_takes_them_too(self, client, acme):
        groups = (await client.get('/portal/groups', headers=acme.admin)).json()['groups']
        default = next(group['id'] for group in groups if group['is_default'])

        put = await _put(client, acme, default, {'docchain_project': 'p-1', 'approvers': [acme.admin_id]})

        assert put.status_code == 200, put.text


class TestTheAudit:
    async def test_a_change_is_audited_with_the_settings_before_and_after(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        settings_on = {**NONE, 'docchain_project': 'p-1', 'approvers': [bob]}

        await _put(client, acme, legal, settings_on)
        await _put(client, acme, legal, settings_on)
        await _put(client, acme, legal, NONE)

        rows = [r for r in audit_rows(actor_user_id=acme.admin_id) if r['method'] == 'PUT']
        details = [r['detail'] for r in reversed(rows)]
        assert len(details) == 3
        assert json.loads(details[0]['approvals']['from']) == NONE
        assert json.loads(details[0]['approvals']['to']) == settings_on
        assert details[1] is None
        assert json.loads(details[2]['approvals']['to']) == NONE


class TestThePack:
    async def test_a_person_gets_their_groups_settings_signed(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(
            client,
            acme,
            legal,
            {'tiers': RULES, 'require_signed_from_tier': 2, 'docchain_project': 'p-1', 'approvers': [bob]},
        )

        body, policy, _ = await _signed_policy(client, session)

        claim = {
            'mode': 'ask',
            'set_on': f'group {legal}',
            'tiers': RULES,
            'require_signed_from_tier': 2,
            'docchain_project': 'p-1',
            'approvers': [bob],
        }
        assert body['approvals'] == claim
        assert policy['approvals'] == claim

    async def test_a_setting_that_is_not_set_is_left_out(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(client, acme, legal, {'tiers': RULES[:1]})

        _, policy, _ = await _signed_policy(client, session)

        assert policy['approvals'] == {'mode': 'ask', 'set_on': f'group {legal}', 'tiers': RULES[:1]}

    async def test_without_settings_the_pack_is_what_it_was(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        _, session = await acme.person('ada@acme.com', legal)
        before, before_policy, etag = await _signed_policy(client, session)

        await _put(client, acme, legal, {'docchain_project': 'p-1', 'approvers': [bob]})
        _, _, with_settings = await _signed_policy(client, session)
        await _put(client, acme, legal, NONE)
        after, after_policy, etag_after = await _signed_policy(client, session)

        assert 'approvals' not in before and 'approvals' not in before_policy
        assert with_settings != etag
        assert etag_after == etag
        assert 'approvals' not in after and 'approvals' not in after_policy

    async def test_a_change_reaches_the_next_poll(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        _, _, etag = await _signed_policy(client, session)

        await _put(client, acme, legal, {'require_signed_from_tier': 1})
        revalidated = await client.get('/portal/me/group/pack', headers={**session, 'If-None-Match': etag})

        assert revalidated.status_code == 200
        assert revalidated.json()['approvals']['require_signed_from_tier'] == 1

    async def test_an_approver_who_left_is_left_out(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        cy, _ = await acme.person('cy@acme.com')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(client, acme, legal, {'docchain_project': 'p-1', 'approvers': [bob, cy]})
        async with shared_plane() as db:
            await db.execute(update(OrgMembership).where(OrgMembership.user_id == cy).values(status='deactivated'))
            await db.commit()

        _, policy, _ = await _signed_policy(client, session)

        assert policy['approvals']['approvers'] == [bob]

    async def test_another_groups_people_get_none(self, client, acme):
        legal = await acme.group('Legal')
        sales = await acme.group('Sales')
        _, session = await acme.person('sam@acme.com', sales)
        await _put(client, acme, legal, {'docchain_project': 'p-1', 'approvers': [acme.admin_id]})

        body, policy, _ = await _signed_policy(client, session)

        assert 'approvals' not in body and 'approvals' not in policy

    def test_an_apps_claim_is_what_it_was(self):
        """The machine pack's claim gains no keys: its signature and its ETag stay as they were."""
        claim = PackApprovals(mode='rules', set_on='app a-1')

        assert claim.model_dump(mode='json') == {'mode': 'rules', 'set_on': 'app a-1'}
        assert json.loads(claim.model_dump_json()) == {'mode': 'rules', 'set_on': 'app a-1'}


class TestWhereTheyAreKept:
    async def test_an_erased_account_is_named_nowhere(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        ada, _ = await acme.person('ada@acme.com')
        await _put(client, acme, legal, {'docchain_project': 'p-1', 'approvers': [bob, ada]})

        await GroupPersonErasureDB().forget_person(acme.org_id, user_id=bob)
        await GroupPersonErasureDB().forget_person(acme.org_id, user_id=acme.admin_id)

        rows = await _approver_rows(acme.org_id)
        assert [row.user_id for row in rows] == [ada]
        assert rows[0].added_by_user_id is None
        assert (await _get(client, acme, legal))['docchain_project'] == 'p-1'

    async def test_a_copied_group_keeps_them(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        stored = {'tiers': RULES, 'require_signed_from_tier': 3, 'docchain_project': 'p-1', 'approvers': [bob]}
        await _put(client, acme, legal, stored)

        copy = await client.post(f'/portal/groups/{legal}/copy', json={'name': 'Legal 2'}, headers=acme.admin)

        assert copy.status_code == 201, copy.text
        assert await _get(client, acme, copy.json()['id']) == {**stored, 'tiers': RULES_READ, 'remote': False}

    async def test_a_deleted_group_takes_its_approvers(self, client, acme):
        legal = await acme.group('Legal')
        await _put(client, acme, legal, {'approvers': [acme.admin_id]})

        deleted = await client.delete(f'/portal/groups/{legal}', headers=acme.admin)

        assert deleted.status_code == 204, deleted.text
        assert await _approver_rows(acme.org_id) == []

    async def test_a_subject_access_export_finds_them(self, client, acme):
        legal = await acme.group('Legal')
        bob, _ = await acme.person('bob@acme.com')
        await _put(client, acme, legal, {'approvers': [bob]})

        roles = await SubjectAccessDB().group_approver_roles(acme.org_id, user_id=bob)
        named = await SubjectAccessDB().things_they_created(org_id=acme.org_id, user_id=acme.admin_id)

        assert [(row.group_id, row.added_by_user_id) for row in roles] == [(legal, acme.admin_id)]
        assert [row.group_id for row in named.group_approvers] == [legal]


class TestHowLongAnAskWaitsAndWhetherItWaitsForAPhone:
    """`ttl_seconds` on a tier rule (igni-core CORE-7) and `remote` (CORE-8) reach the pack as igni reads them."""

    async def test_the_admin_sets_and_reads_them(self, client, acme):
        legal = await acme.group('Legal')
        body = {
            'tiers': [
                {'match': 'git_destructive', 'tier': 3, 'ttl_seconds': HOUR},
                {'match': 'shell_execute', 'tier': 1, 'ttl_seconds': None},
            ],
            'require_signed_from_tier': None,
            'docchain_project': 'p-1',
            'remote': True,
            'approvers': [],
        }

        put = await _put(client, acme, legal, body)

        assert put.status_code == 200, put.text
        assert put.json() == body
        assert await _get(client, acme, legal) == body

    async def test_the_shortest_and_the_longest_are_taken(self, client, acme):
        legal = await acme.group('Legal')
        tiers = [
            {'match': 'git_destructive', 'tier': 3, 'ttl_seconds': 60},
            {'match': 'shell_execute', 'tier': 1, 'ttl_seconds': 30 * DAY},
        ]

        put = await _put(client, acme, legal, {'tiers': tiers})

        assert put.status_code == 200, put.text
        assert (await _get(client, acme, legal))['tiers'] == tiers

    async def test_a_person_gets_them_signed(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(
            client,
            acme,
            legal,
            {
                'tiers': [
                    {'match': 'git_destructive', 'tier': 3, 'ttl_seconds': 15 * 60},
                    {'match': 'shell_execute', 'tier': 1},
                ],
                'docchain_project': 'p-1',
                'remote': True,
            },
        )

        body, policy, _ = await _signed_policy(client, session)

        claim = {
            'mode': 'ask',
            'set_on': f'group {legal}',
            'tiers': [
                {'match': 'git_destructive', 'tier': 3, 'ttl_seconds': 15 * 60},
                {'match': 'shell_execute', 'tier': 1},
            ],
            'docchain_project': 'p-1',
            'remote': True,
        }
        assert body['approvals'] == claim
        assert policy['approvals'] == claim

    async def test_remote_off_and_no_lifetime_are_left_out_of_the_pack(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(client, acme, legal, {'tiers': RULES_READ, 'docchain_project': 'p-1', 'remote': False})

        _, policy, _ = await _signed_policy(client, session)

        assert policy['approvals'] == {
            'mode': 'ask',
            'set_on': f'group {legal}',
            'tiers': RULES,
            'docchain_project': 'p-1',
        }

    async def test_either_one_reaches_the_next_poll(self, client, acme):
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(client, acme, legal, {'tiers': RULES[:1], 'docchain_project': 'p-1'})
        _, _, etag = await _signed_policy(client, session)

        await _put(client, acme, legal, {'tiers': [{**RULES[0], 'ttl_seconds': HOUR}], 'docchain_project': 'p-1'})
        _, lifetime, with_lifetime = await _signed_policy(client, session)
        with_an_hour = {'tiers': [{**RULES[0], 'ttl_seconds': HOUR}], 'docchain_project': 'p-1'}
        await _put(client, acme, legal, {**with_an_hour, 'remote': True})
        _, remote, with_remote = await _signed_policy(client, session)

        assert len({etag, with_lifetime, with_remote}) == 3
        assert lifetime['approvals']['tiers'] == [{**RULES[0], 'ttl_seconds': HOUR}]
        assert 'remote' not in lifetime['approvals']
        assert remote['approvals']['remote'] is True

    async def test_settings_stored_before_them_read_as_unset(self, client, acme):
        """A group set before the two keys existed: its stored JSON lacks them, and reads, and its pack is unchanged."""
        legal = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', legal)
        await _put(client, acme, legal, {'tiers': RULES, 'docchain_project': 'p-1'})
        _, policy, etag = await _signed_policy(client, session)
        async with TenantSessions().session_scope(acme.org_id) as db:
            await db.execute(
                update(OrgGroup)
                .where(OrgGroup.id == legal)
                .values(approvals=json.dumps({'tiers': RULES, 'docchain_project': 'p-1'}))
            )

        read = await _get(client, acme, legal)
        _, policy_after, etag_after = await _signed_policy(client, session)

        assert read == {**NONE, 'tiers': RULES_READ, 'docchain_project': 'p-1'}
        assert policy_after['approvals'] == policy['approvals']
        assert etag_after == etag

    async def test_a_change_to_either_is_audited(self, client, acme):
        legal = await acme.group('Legal')
        before = {**NONE, 'tiers': RULES_READ[:1], 'docchain_project': 'p-1'}
        after = {**before, 'tiers': [{**RULES[0], 'ttl_seconds': DAY}], 'remote': True}

        await _put(client, acme, legal, before)
        await _put(client, acme, legal, after)

        rows = [r for r in audit_rows(actor_user_id=acme.admin_id) if r['method'] == 'PUT']
        detail = rows[0]['detail']['approvals']
        assert json.loads(detail['from']) == before
        assert json.loads(detail['to']) == after

    def test_an_apps_claim_still_gains_no_keys(self):
        claim = PackApprovals(mode='ask', set_on='app a-1', remote=None)

        assert json.loads(claim.model_dump_json()) == {'mode': 'ask', 'set_on': 'app a-1'}
