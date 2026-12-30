"""An organisation with DocChain's extension and a decision watch, the asks DocChain sends it, and people's phones.

For tests of what happens when an ask waits (SRV-5, SRV-7): DocChain's
`pending` event, signed as DocChain signs it, and phones as SRV-1 keeps them.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
import json
import secrets
import uuid

from httpx import AsyncClient

from app.api.base_v1.schema.devices import DevicePushToken, Jwk
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device, DeviceKey
from app.services.devices.binding import DeviceBinding
from tests.cloud_world import CloudOrg, shipped
from tests.device_attestations import PhoneKeys

DOCCHAIN = 'igni.docchain'
WATCH = 'w-agent-actions'
SECRET = 'whsec-' + 'c' * 40
EVENTS = '/docchain/watch-events'


async def docchain_world(client: AsyncClient, *people: str) -> dict:
    """Acme with DocChain's extension and decision watch, and a person for each name (`name@acme.com`)."""
    acme = await CloudOrg(client).create()
    service = await shipped(
        client, DOCCHAIN, contributes={'pages': [{'kind': DOCCHAIN, 'label': 'DocChain', 'sidebar': True}]}
    )
    kept = await client.put(
        f'/portal/orgs/{acme.org_id}/docchain/decision-watch',
        json={'watch_id': WATCH, 'secret': SECRET},
        headers=acme.admin,
    )
    assert kept.status_code == 200, kept.text
    named = {name: await acme.person(f'{name}@acme.com') for name in people}
    return {'acme': acme, 'service': service, **named}


def pending(seq: int, starter: str, *approvers: str, slug: str = 'ask-1', n: int = 1) -> dict:
    """DocChain's `pending` event: `starter`'s agent asked, and `approvers` decide."""
    return {
        'seq': seq,
        'at': datetime.now(timezone.utc).isoformat(),
        'event': 'pending',
        'document_id': f'doc-{slug}',
        'slug': slug,
        'n': n,
        'recipients': [{'user_id': starter, 'email': ''}],
        'recipients_more': False,
        'decision': None,
        'approvers': [{'user_id': who, 'email': ''} for who in approvers],
        'approvers_more': False,
    }


async def send_events(client: AsyncClient, events: list[dict]) -> dict:
    """DocChain delivering `events` to the watch's webhook, signed with its secret."""
    body = json.dumps({'watch_id': WATCH, 'watch_name': 'Agent actions', 'gap': False, 'events': events}).encode()
    stamp = str(int(datetime.now(timezone.utc).timestamp()))
    signature = hmac.new(SECRET.encode(), stamp.encode() + b'.' + body, hashlib.sha256).hexdigest()
    response = await client.post(
        EVENTS,
        content=body,
        headers={'Content-Type': 'application/json', 'X-DocChain-Signature': f't={stamp},v1={signature}'},
    )
    assert response.status_code == 200, response.text
    answer: dict = response.json()
    return answer


def apns_token() -> str:
    return secrets.token_hex(32)


def fcm_token() -> str:
    return f'{secrets.token_urlsafe(16)}:APA91b{secrets.token_urlsafe(100)}'


async def phone(
    org_id: str, user_id: str, *, push: DevicePushToken | None = None, revoked: bool = False, platform: str = 'ios'
) -> str:
    """A phone as SRV-1 keeps one, with the push token it gave, if any. Answers its id."""
    jwks = PhoneKeys().jwks()
    device_id = f'dev_{uuid.uuid4().hex[:16]}'
    devices = DevicesDB()
    added = await devices.add(
        org_id,
        Device(
            id=device_id,
            user_id=user_id,
            platform=platform,
            name='iPhone' if platform == 'ios' else 'Pixel',
            attestation='apple-app-attest',
            attested=True,
            security_level='app-attest',
            created_at=datetime.now(timezone.utc),
        ),
        [
            DeviceKey(device_id=device_id, role=role, kid=DeviceBinding.thumbprint(Jwk(**jwk)), x=jwk['x'], y=jwk['y'])
            for role, jwk in jwks.items()
        ],
    )
    assert added
    if push is not None:
        given = await devices.give_push_token(
            org_id, user_id=user_id, device_id=device_id, push=push, at=datetime.now(timezone.utc)
        )
        assert given is True
    if revoked:
        assert await devices.revoke(
            org_id, user_id=user_id, device_id=device_id, by=user_id, at=datetime.now(timezone.utc)
        )
    return device_id


def iphone_token(environment: str = 'production') -> DevicePushToken:
    return DevicePushToken(provider='apns', token=apns_token(), environment=environment)


def android_token() -> DevicePushToken:
    return DevicePushToken(provider='fcm', token=fcm_token())
