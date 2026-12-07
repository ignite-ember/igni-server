"""What the running-limit tests share: a clean slate in Redis, the gateway's snapshot, and the paths."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from httpx import AsyncClient
import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.cloud_live import _KEY
from app.db.redis.keys import key
from tests.cloud_world import CloudOrg


async def forget_capacity_state() -> None:
    """No snapshot held and no document or report remembered: the database is truncated between tests, Redis not."""
    client = aioredis.from_url(settings.redis_url)
    try:
        await client.delete(_KEY)
        async for found in client.scan_iter(match=key('capacity', '*')):
            await client.delete(found)
    finally:
        await client.aclose()


def snapshot(
    *,
    vms: list[dict[str, object]] | None = None,
    waiting: list[dict[str, object]] | None = None,
    revision: str | None = None,
    source: str = 'server',
    capabilities: tuple[str, ...] = ('capacity_limits', 'queue_v1'),
    ago: float = 0,
) -> dict[str, object]:
    """A gateway's cloud-live snapshot, from a Fleet that enforces limits unless *capabilities* says otherwise."""
    taken = datetime.now(timezone.utc) - timedelta(seconds=ago)
    body: dict[str, object] = {
        'taken_at': taken.isoformat(),
        'interval_s': 5,
        'vms': vms or [],
        'nodes': [],
        'capabilities': list(capabilities),
        'waiting': waiting or [],
    }
    if capabilities:
        body['capacity'] = {'source': source, 'revision': revision, 'fetched_at': taken.isoformat()}
    return body


async def report(client: AsyncClient, gateway: dict[str, str], body: dict[str, object]) -> None:
    response = await client.put('/platform/cloud-live', json=body, headers=gateway)
    assert response.status_code == 200 and response.json()['recorded'], response.text


def waiter(org: CloudOrg, producer_id: str, **more: object) -> dict[str, object]:
    since = (datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat()
    body: dict[str, object] = {
        'org_id': org.org_id,
        'kind': 'app',
        'producer_id': producer_id,
        'app_id': producer_id,
        'profile_id': None,
        'class': 'live',
        'reason': 'org_limit',
        'blocked_by': ['org_limit'],
        'position': 1,
        'limit': 2,
        'running': 2,
        'priority': 5,
        'level': 5,
        'since': since,
        'eta_s': None,
        'interactive': True,
        'detail': None,
    }
    body.update(more)
    return body


def org_path(org: CloudOrg, rest: str = '') -> str:
    return f'/portal/orgs/{org.org_id}/capacity{rest}'
