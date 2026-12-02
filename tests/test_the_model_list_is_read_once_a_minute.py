"""`ChatModelCatalog`: each model the pool serves and the API it is served on, read once per TTL.

`/chat/models` is called by every client on start; the listing is
cached so that does not reach the pool each time; a caller's first model
leads its answer only. A failed read is not cached, and `clear` forgets.
"""

from __future__ import annotations

import asyncio

import pytest

from app.api.base_v1.schema.chat import ChatModelEntry
from app.services.ai.chat.catalog import ChatModelCatalog
from app.services.ai.providers.kinds import Wire
from app.services.ai.schemas import ServedModel
from tests.chat_proxy import pools


class _Pool:
    """A pool whose `served_models` answers each read in turn; an exception answer is raised."""

    def __init__(self, *answers: dict[str, Wire] | Exception) -> None:
        self._answers = list(answers)
        self.reads = 0
        self.orgs: list[str | None] = []

    async def served_models(self, *, org_id: str | None) -> list[ServedModel]:
        self.orgs.append(org_id)
        answer = self._answers[min(self.reads, len(self._answers) - 1)]
        self.reads += 1
        if isinstance(answer, Exception):
            raise answer
        return [ServedModel(id=model, wire=wire, multimodal=False) for model, wire in answer.items()]


def _catalog(pool: _Pool, *, ttl: float = 60) -> ChatModelCatalog:
    return ChatModelCatalog(pools=pools(pool), ttl=ttl)  # type: ignore[arg-type]


_TWO = {'m-a': Wire.OPENAI, 'm-b': Wire.OPENAI}
_LATER = {'m-c': Wire.OPENAI}


async def test_each_model_is_listed_once_in_the_order_first_named():
    assert await _catalog(_Pool(_TWO)).models(org_id='org-1') == [ChatModelEntry(id='m-a'), ChatModelEntry(id='m-b')]


async def test_each_model_says_which_api_serves_it():
    pool = _Pool({'gpt': Wire.OPENAI, 'claude': Wire.ANTHROPIC})
    assert await _catalog(pool).models(org_id='org-1') == [
        ChatModelEntry(id='gpt', api=Wire.OPENAI),
        ChatModelEntry(id='claude', api=Wire.ANTHROPIC),
    ]


async def test_a_second_call_within_the_ttl_does_not_reach_the_pool():
    pool = _Pool(_TWO, _LATER)
    catalog = _catalog(pool)

    await catalog.models(org_id='org-1')
    again = await catalog.models(org_id='org-1')

    assert pool.reads == 1
    assert [m.id for m in again] == ['m-a', 'm-b']


async def test_after_the_ttl_the_pool_is_read_again():
    pool = _Pool(_TWO, _LATER)
    catalog = _catalog(pool, ttl=0.05)

    await catalog.models(org_id='org-1')
    await asyncio.sleep(0.1)

    assert [m.id for m in await catalog.models(org_id='org-1')] == ['m-c']
    assert pool.reads == 2


async def test_clear_forgets_the_listing():
    pool = _Pool(_TWO, _LATER)
    catalog = _catalog(pool)
    await catalog.models(org_id='org-1')

    catalog.clear()

    assert [m.id for m in await catalog.models(org_id='org-1')] == ['m-c']


async def test_a_failed_read_is_not_cached():
    pool = _Pool(ConnectionError('redis down'), _TWO)
    catalog = _catalog(pool)

    with pytest.raises(ConnectionError):
        await catalog.models(org_id='org-1')

    assert [m.id for m in await catalog.models(org_id='org-1')] == ['m-a', 'm-b']


async def test_a_caller_that_changes_its_list_does_not_change_the_cache():
    catalog = _catalog(_Pool(_TWO))

    (await catalog.models(org_id='org-1')).clear()

    assert len(await catalog.models(org_id='org-1')) == 2


async def test_no_node_at_all_is_an_empty_list_and_not_cached():
    """The last registered node stopped or expired — a cluster stopped
    overnight — answered 500 to every client's model discovery."""
    from app.services.ai.backend_provider import BackendConfigError

    pool = _Pool(BackendConfigError('No inference backends are available.'), _TWO)
    catalog = _catalog(pool)

    assert await catalog.models(org_id='org-1') == []
    assert [m.id for m in await catalog.models(org_id='org-1')] == [
        'm-a',
        'm-b',
    ], 'the first node back is listed at once'


async def test_the_pool_is_asked_for_the_organisation_listed_for():
    pool = _Pool(_TWO)

    await _catalog(pool).models(org_id='org-7')

    assert pool.orgs == ['org-7']


async def test_no_organisation_is_cached_apart_from_every_organisation():
    pool = _Pool(_TWO, _LATER)
    catalog = _catalog(pool)

    await catalog.models(org_id='org-1')
    alone = await catalog.models(org_id=None)

    assert [m.id for m in alone] == ['m-c']
    assert pool.orgs == ['org-1', None]


async def test_the_model_named_first_leads_and_the_cache_keeps_the_pools_order():
    pool = _Pool(_TWO)
    catalog = _catalog(pool)

    led = await catalog.models(org_id='org-1', first='m-b')
    plain = await catalog.models(org_id='org-1')

    assert [m.id for m in led] == ['m-b', 'm-a']
    assert [m.id for m in plain] == ['m-a', 'm-b']
    assert pool.reads == 1


async def test_a_first_model_no_connection_serves_is_not_listed():
    assert [m.id for m in await _catalog(_Pool(_TWO)).models(org_id='org-1', first='gone')] == ['m-a', 'm-b']
