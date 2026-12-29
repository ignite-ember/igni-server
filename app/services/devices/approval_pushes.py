"""Telling an approver's phones that an ask waits, through igni's push relay (SRV-7, docs/devices.md "Pushes").

igni server reaches nothing outside the customer's network, and cannot hold
Apple's or Google's credentials for igni's app, which are Ignite Ember's. So
when SRV-5 tells approvers that an ask waits (`AskNotices`), each one's
active phones that gave a push token are named to igni's push relay (SRV-9),
which pushes for igni server.

* **Off unless chosen.** Only with `PUSH_RELAY_ENABLED` on, and the
  `PUSH_RELAY_URL` and `PUSH_RELAY_KEY` Ignite Ember gives (no address is
  built in), and never under `IGNI_AIR_GAPPED`
  (`Settings.push_relay_on`). Off, nothing is read and nothing is sent.
* **Ids only.** The relay is sent the organisation's id, the ask's slug and
  each phone's push token: not the tool, its input, who asked or why. The
  phone reads the ask itself, from this server and DocChain, before it shows
  more than "An agent is waiting on you".
* **Once.** Only the approvers told now are pushed, so DocChain sending an
  event again pushes nobody twice; the relay's collapse id (the slug) would
  fold a repeat on the phone anyway.
* **Gone tokens go.** A token the relay says will never work again (APNs
  410, FCM `UNREGISTERED`) is dropped from its phone, unless the phone has
  sent another since.
* **Best effort.** A relay that is down, slow or refuses this deployment's
  key is logged, and the ask's notification stands: an open igni still hears
  of the ask within seconds. Nothing logged names a token.
"""

from __future__ import annotations

from collections.abc import Iterable
import logging
from typing import Literal

import httpx
from pydantic import BaseModel, ValidationError

from app.config import settings
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device

logger = logging.getLogger(__name__)

#: The relay's one route.
PUSHES_PATH = '/v1/pushes'
#: The relay takes at most this many phones a call.
BATCH = 50
#: Seconds to wait on the relay, which waits on Apple and Google in turn.
TIMEOUT_SECONDS = 15.0


class _Outcome(BaseModel):
    status: Literal['sent', 'gone', 'failed']
    reason: str = ''


class _RelayAnswer(BaseModel):
    results: list[_Outcome]


class PushRound(BaseModel):
    """What became of one ask's pushes: how many phones each way, for the log and for tests."""

    sent: int = 0
    gone: int = 0
    failed: int = 0


class ApprovalPushes:
    def __init__(self, *, devices: DevicesDB | None = None, http: httpx.AsyncClient | None = None) -> None:
        self._devices = devices or DevicesDB()
        self._http = http

    async def ask_waits(self, org_id: str, slug: str, user_ids: Iterable[str]) -> PushRound:
        """Push each of these people's phones that an ask, `slug`, waits in the organisation."""
        pushed = PushRound()
        if not settings.push_relay_on:
            return pushed
        phones = await self._devices.push_targets(org_id, user_ids)
        if not phones:
            return pushed
        client = self._http or httpx.AsyncClient(timeout=TIMEOUT_SECONDS)
        try:
            for start in range(0, len(phones), BATCH):
                await self._push(client, org_id, slug, phones[start : start + BATCH], pushed)
        finally:
            if self._http is None:
                await client.aclose()
        logger.info(
            'Pushed an ask to %d phones through the relay: %d sent, %d gone, %d failed (org %s)',
            len(phones),
            pushed.sent,
            pushed.gone,
            pushed.failed,
            org_id,
        )
        return pushed

    async def _push(
        self, client: httpx.AsyncClient, org_id: str, slug: str, phones: list[Device], pushed: PushRound
    ) -> None:
        body = {
            'org': org_id,
            'slug': slug,
            'to': [
                {'provider': phone.push_provider, 'token': phone.push_token}
                | ({'environment': phone.push_environment} if phone.push_environment else {})
                for phone in phones
            ],
        }
        answer = await self._ask(client, body)
        if answer is None or len(answer.results) != len(phones):
            pushed.failed += len(phones)
            return
        for phone, outcome in zip(phones, answer.results):
            if outcome.status == 'gone' and phone.push_token:
                await self._devices.drop_push_token(org_id, device_id=phone.id, token=phone.push_token)
            setattr(pushed, outcome.status, getattr(pushed, outcome.status) + 1)

    @staticmethod
    async def _ask(client: httpx.AsyncClient, body: dict) -> _RelayAnswer | None:
        url = f'{settings.push_relay_url.rstrip("/")}{PUSHES_PATH}'
        try:
            response = await client.post(url, json=body, headers={'Authorization': f'Bearer {settings.push_relay_key}'})
        except httpx.HTTPError as exc:
            logger.warning('The push relay could not be reached (%s); no phone was pushed', type(exc).__name__)
            return None
        if response.status_code == 401:
            logger.error("The push relay refused this deployment's key: check PUSH_RELAY_KEY")
            return None
        if response.status_code != 200:
            logger.warning('The push relay answered %d; no phone was pushed', response.status_code)
            return None
        try:
            return _RelayAnswer.model_validate_json(response.content)
        except ValidationError:
            logger.warning('The push relay answered with something other than its results')
            return None
