"""A person's agent gets a token of its own for a service, naming whose agent it is (§9.3).

A person decides on what their igni asks, and DocChain never lets a
document's writer decide on it: so a person's igni writes its asks as the
person's agent, not as them. This is the token it writes with: an app's
kind, for `agent-<user id>`, from the person's own session under the
person's own checks.
"""

from __future__ import annotations

import jwt
import pytest

from app.db.sql.user import UserDB
from app.services.auth.jwt_service import JWTService
from tests.cloud_world import CloudOrg, shipped
from tests.conftest import make_token

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'


def _claims(token: str) -> dict:
    return jwt.decode(token, options={'verify_signature': False})


@pytest.fixture
async def world(client):
    acme = await CloudOrg(client).create()
    docchain = await shipped(client, 'igni.docchain')
    ada, _ = await acme.person('ada@acme.com', full_name='Ada Lovelace')
    return {'acme': acme, 'docchain': docchain, 'ada': ada}


async def _exchange(client, world, subject_token: str, **extra: str):
    return await client.post(
        '/oauth/token',
        data={
            'grant_type': EXCHANGE,
            'subject_token': subject_token,
            'subject_token_type': ACCESS,
            'audience': world['docchain'].base_url,
            **extra,
        },
    )


async def test_a_persons_agent_gets_its_own_token_naming_whose_it_is(client, world):
    session = make_token(world['ada'], org_id=world['acme'].org_id)

    response = await _exchange(client, world, session, actor='agent')

    assert response.status_code == 200, response.text
    assert response.json()['expires_in'] == 600
    claims = _claims(response.json()['access_token'])
    assert claims['token_use'] == 'app'
    assert claims['sub'] == f'agent-{world["ada"]}'
    assert claims['kind'] == 'app'
    assert claims['agent_of'] == world['ada']
    assert claims['org'] == world['acme'].org_id
    assert claims['aud'] == world['docchain'].base_url
    assert claims['name'] == "Ada Lovelace's igni"


async def test_the_agent_is_given_nothing_for_being_the_person(client, world):
    session = make_token(world['ada'], org_id=world['acme'].org_id)
    access = (await _exchange(client, world, session, actor='agent')).json()['access_token']

    claims = _claims(access)

    assert not {'email', 'org_role', 'org_name', 'group', 'super_admin'} & set(claims)
    assert JWTService().decode_token(access).user_id is None
    again = await _exchange(client, world, access, actor='agent')
    assert again.json()['error'] == 'invalid_grant'


async def test_without_an_actor_the_person_still_gets_their_own(client, world):
    session = make_token(world['ada'], org_id=world['acme'].org_id)

    claims = _claims((await _exchange(client, world, session)).json()['access_token'])

    assert (claims['token_use'], claims['sub']) == ('user', world['ada'])
    assert 'agent_of' not in claims


async def test_the_agent_gets_nothing_the_person_would_not(client, world):
    session = make_token(world['ada'], org_id=world['acme'].org_id)
    await UserDB().delete(world['ada'])

    response = await _exchange(client, world, session, actor='agent')

    assert response.json()['error'] == 'invalid_grant'


async def test_only_an_agent_is_asked_for(client, world):
    session = make_token(world['ada'], org_id=world['acme'].org_id)

    response = await _exchange(client, world, session, actor='admin')

    assert response.status_code == 400
    assert response.json()['error'] == 'invalid_request'


async def test_an_app_already_writes_as_itself(client, world):
    acme = world['acme']
    app = await acme.app('review-bot')
    enabled = await client.put(
        f'/portal/apps/{app.client_id}/extensions/igni.docchain', json={'enabled': True}, headers=acme.admin
    )
    assert enabled.status_code == 204, enabled.text
    app_token = (await acme.app_token(app))['Authorization'].removeprefix('Bearer ')

    response = await _exchange(client, world, app_token, actor='agent')

    assert response.status_code == 200, response.text
    claims = _claims(response.json()['access_token'])
    assert (claims['token_use'], claims['sub']) == ('app', app.client_id)
    assert 'agent_of' not in claims
