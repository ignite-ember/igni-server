"""An organisation's own model connections, and the operator's backends as its fallback.

A portal connection is owned by one organisation; the operator's backends
(the static list, registered nodes) have no owner and serve everyone. The
router picks among the connections the caller's organisation may use — its
own and the operator's ("shared") — preferring its own, and
never routes one organisation's traffic to another's connection.

Every preference test runs with the shared connection listed *first*, and
again listed last: on an idle pool `_least_loaded` breaks ties by list
order, so a test with one order only would pass with the preference
deleted.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from app.monitoring import CHAT_LEASES
from app.services.ai.backend import InferenceBackend
from app.services.ai.backend_pool import InferenceBackendPool
from app.services.ai.backend_provider import BackendConfigError, InferenceBackendProvider
from app.services.ai.chat.catalog import ChatModelCatalog
from app.services.ai.connection_scope import ConnectionScope
from app.services.ai.providers.kinds import BackendKind, Wire
from app.services.ai.schemas import (
    AllBackendsDrainedError,
    ModelNotAvailableError,
    NoBackendAvailableError,
    ServedModel,
)
from tests.backend_pool_fakes import FakeRedis, FakeRegistry

ORG_A = 'org-a'
ORG_B = 'org-b'


def _backend(
    backend_id: str, *, owner: str | None = None, model: str = 'm', max_concurrent: int = 4, kind=BackendKind.OPENAI
) -> InferenceBackend:
    return InferenceBackend(
        id=backend_id,
        base_url=f'http://{backend_id}.internal:8000/v1',
        model=model,
        max_concurrent=max_concurrent,
        owner_org_id=owner,
        kind=kind,
        **({'api_key': 'k'} if kind is BackendKind.ANTHROPIC else {}),
    )


class _Pinned:
    """Each organisation's own database, as the provider reads it: its rows in the order given."""

    def __init__(self, backends: list[InferenceBackend]) -> None:
        self._backends = backends

    async def list_all(self, org_id: str):
        return [
            SimpleNamespace(node_id=backend.id, enabled=True, backend=backend)
            for backend in self._backends
            if backend.owner_org_id == org_id
        ]

    async def to_backend(self, row, org_id: str) -> InferenceBackend:
        return row.backend


class _Drains:
    def __init__(self, drained: set[str] | None = None) -> None:
        self.drained = drained or set()

    async def drained_ids(self) -> set[str]:
        return set(self.drained)

    async def all(self):
        return {}


def _pool(backends: list[InferenceBackend], *, drained: set[str] | None = None) -> InferenceBackendPool:
    # The operator's backends (no owner) come from the static list; each organisation's from its database.
    shared = [backend.model_dump(mode='json') for backend in backends if backend.owner_org_id is None]
    provider = InferenceBackendProvider(
        path='', inline=json.dumps(shared) if shared else '', registry=FakeRegistry(), pinned=_Pinned(backends)
    )
    pool = InferenceBackendPool(provider=provider, drains=_Drains(drained))  # type: ignore[arg-type]
    redis = FakeRedis()

    async def _redis() -> FakeRedis:
        return redis

    pool._get_redis = _redis  # type: ignore[method-assign]
    return pool


ORDERS = pytest.mark.parametrize('shared_first', [True, False], ids=['shared-listed-first', 'own-listed-first'])


def _listed(own: InferenceBackend, shared: InferenceBackend, shared_first: bool) -> list[InferenceBackend]:
    return [shared, own] if shared_first else [own, shared]


class TestIsolation:
    async def test_another_organisations_connection_is_never_chosen(self):
        """Org B's own connection is idle and serves the model; org A's traffic still goes to the shared one."""
        pool = _pool([_backend('b-own', owner=ORG_B), _backend('shared')])

        chosen = set()
        for index in range(12):
            lease = await pool.acquire(f'user-{index}', org_id=ORG_A, model='m')
            chosen.add(lease.backend_id)
            await pool.release(lease)
        assert chosen == {'shared'}

    async def test_with_no_shared_connection_the_model_is_not_there(self):
        """Org B serving the model does not make it available to org A — and the refusal does not name B's."""
        pool = _pool([_backend('b-own', owner=ORG_B, model='b-model'), _backend('shared', model='m')])

        with pytest.raises(ModelNotAvailableError) as caught:
            await pool.acquire('ada', org_id=ORG_A, model='b-model')
        assert 'b-model' not in caught.value.available
        assert caught.value.available == ['m']

    async def test_a_failover_from_the_shared_connection_never_lands_on_another_organisations(self):
        pool = _pool([_backend('shared'), _backend('b-own', owner=ORG_B)])

        lease = await pool.acquire('ada', org_id=ORG_A, model='m', exclude_backend_id='shared')

        assert lease.backend_id == 'shared', 'the excluded node is retried rather than anything of org B'

    async def test_a_full_shared_pool_does_not_spill_onto_another_organisations(self):
        pool = _pool([_backend('shared', max_concurrent=1), _backend('b-own', owner=ORG_B)])
        await pool.acquire('ada', org_id=ORG_A, model='m')

        with pytest.raises(NoBackendAvailableError):
            await pool.acquire('bo', org_id=ORG_A, model='m')

    async def test_no_organisation_gets_the_shared_connections_only(self):
        pool = _pool([_backend('a-own', owner=ORG_A), _backend('shared')])

        chosen = {(await pool.acquire(f'u-{i}', org_id=None, model='m')).backend_id for i in range(4)}

        assert chosen == {'shared'}

    async def test_only_another_organisations_connections_is_nothing_configured(self):
        """And the message names none of them."""
        pool = _pool([_backend('b-secret-node', owner=ORG_B)])

        with pytest.raises(BackendConfigError) as caught:
            await pool.acquire('ada', org_id=ORG_A)
        assert 'b-secret-node' not in str(caught.value)
        assert 'this organisation' in str(caught.value)

    async def test_every_visible_node_drained_names_only_the_visible(self):
        pool = _pool([_backend('shared'), _backend('b-own', owner=ORG_B)], drained={'shared'})

        with pytest.raises(AllBackendsDrainedError) as caught:
            await pool.acquire('ada', org_id=ORG_A)
        assert 'b-own' not in str(caught.value)
        assert 'shared' in str(caught.value)

    async def test_the_owning_organisation_does_use_its_own(self):
        pool = _pool([_backend('b-own', owner=ORG_B, model='b-model'), _backend('shared')])

        assert (await pool.acquire('bo', org_id=ORG_B, model='b-model')).backend_id == 'b-own'


class TestOwnFirstThenShared:
    @ORDERS
    async def test_the_organisations_own_is_preferred(self, shared_first):
        own, shared = _backend('a-own', owner=ORG_A), _backend('shared')
        pool = _pool(_listed(own, shared, shared_first))

        chosen = {(await pool.acquire(f'u-{i}', org_id=ORG_A, model='m')).backend_id for i in range(3)}

        assert chosen == {'a-own'}

    @ORDERS
    async def test_with_no_model_named_the_own_is_still_preferred(self, shared_first):
        own, shared = _backend('a-own', owner=ORG_A), _backend('shared')
        pool = _pool(_listed(own, shared, shared_first))

        assert (await pool.acquire('ada', org_id=ORG_A)).backend_id == 'a-own'

    @ORDERS
    async def test_the_shared_one_takes_over_when_the_own_is_full(self, shared_first):
        own, shared = _backend('a-own', owner=ORG_A, max_concurrent=1), _backend('shared')
        pool = _pool(_listed(own, shared, shared_first))

        first = await pool.acquire('ada', org_id=ORG_A, model='m')
        second = await pool.acquire('bo', org_id=ORG_A, model='m')

        assert (first.backend_id, second.backend_id) == ('a-own', 'shared')

    @ORDERS
    async def test_the_shared_one_takes_over_when_the_own_is_drained(self, shared_first):
        own, shared = _backend('a-own', owner=ORG_A), _backend('shared')
        pool = _pool(_listed(own, shared, shared_first), drained={'a-own'})

        assert (await pool.acquire('ada', org_id=ORG_A, model='m')).backend_id == 'shared'

    @ORDERS
    async def test_a_failover_from_the_own_goes_to_the_shared(self, shared_first):
        own, shared = _backend('a-own', owner=ORG_A), _backend('shared')
        pool = _pool(_listed(own, shared, shared_first))

        lease = await pool.acquire('ada', org_id=ORG_A, model='m', exclude_backend_id='a-own')

        assert lease.backend_id == 'shared'

    @ORDERS
    async def test_a_failover_prefers_another_own_connection_over_the_shared(self, shared_first):
        own, shared = _backend('a-own', owner=ORG_A), _backend('shared')
        pool = _pool([*_listed(own, shared, shared_first), _backend('a-own-2', owner=ORG_A)])

        lease = await pool.acquire('ada', org_id=ORG_A, model='m', exclude_backend_id='a-own')

        assert lease.backend_id == 'a-own-2'

    async def test_a_model_only_the_shared_serves_goes_to_the_shared(self):
        pool = _pool([_backend('a-own', owner=ORG_A, model='own-model'), _backend('shared', model='m')])

        assert (await pool.acquire('ada', org_id=ORG_A, model='m')).backend_id == 'shared'

    async def test_an_organisation_with_no_own_connection_uses_the_shared(self):
        pool = _pool([_backend('shared'), _backend('b-own', owner=ORG_B)])

        assert (await pool.acquire('ada', org_id=ORG_A, model='m')).backend_id == 'shared'

    @ORDERS
    async def test_a_person_moved_to_the_shared_comes_back_once_the_own_has_room(self, shared_first):
        """Stickiness holds within the preference, not across it."""
        own, shared = _backend('a-own', owner=ORG_A, max_concurrent=1), _backend('shared')
        pool = _pool(_listed(own, shared, shared_first))
        blocker = await pool.acquire('blocker', org_id=ORG_A, model='m')
        assert (await pool.acquire('ada', org_id=ORG_A, model='m')).backend_id == 'shared'

        await pool.release(blocker)

        assert (await pool.acquire('ada', org_id=ORG_A, model='m')).backend_id == 'a-own'

    async def test_the_anthropic_wire_follows_the_same_order(self):
        own = _backend('a-claude', owner=ORG_A, kind=BackendKind.ANTHROPIC)
        shared = _backend('shared-claude', kind=BackendKind.ANTHROPIC)
        pool = _pool([shared, own])

        lease = await pool.acquire('ada', org_id=ORG_A, model='m', wire=Wire.ANTHROPIC)

        assert lease.backend_id == 'a-claude'


class TestTheLeaseSaysWhoseConnectionServed:
    async def test_an_own_connection_lease_carries_its_owner_and_scope(self):
        pool = _pool([_backend('a-own', owner=ORG_A)])

        lease = await pool.acquire('ada', org_id=ORG_A)

        assert lease.owner_org_id == ORG_A
        assert lease.scope is ConnectionScope.ORGANIZATION

    async def test_a_shared_lease_is_shared(self):
        lease = await _pool([_backend('shared')]).acquire('ada', org_id=ORG_A)

        assert lease.owner_org_id is None
        assert lease.scope is ConnectionScope.SHARED

    @pytest.mark.parametrize('owner, scope', [(ORG_A, 'organization'), (None, 'shared')])
    async def test_the_lease_counter_counts_by_scope(self, owner, scope):
        before = CHAT_LEASES.labels(scope=scope)._value.get()

        await _pool([_backend('n', owner=owner)]).acquire('ada', org_id=ORG_A)

        assert CHAT_LEASES.labels(scope=scope)._value.get() == before + 1


class TestTheModelListsArePerOrganisation:
    def _pool(self) -> InferenceBackendPool:
        return _pool(
            [
                _backend('a-own', owner=ORG_A, model='a-model'),
                _backend('b-own', owner=ORG_B, model='b-model'),
                _backend('shared', model='shared-model'),
                _backend('shared-claude', model='claude-x', kind=BackendKind.ANTHROPIC),
            ]
        )

    async def test_served_models(self):
        served = await self._pool().served_models(org_id=ORG_A)
        assert {model.id for model in served} == {'a-model', 'shared-model', 'claude-x'}

    async def test_models_on_a_wire(self):
        assert await self._pool().models_on(Wire.OPENAI, org_id=ORG_A) == {'a-model', 'shared-model'}

    async def test_available_models(self):
        names = {name for name, _ in await self._pool().list_available_models(org_id=ORG_B)}
        assert names == {'b-model', 'shared-model', 'claude-x'}

    async def test_no_organisation_lists_the_shared_only(self):
        assert {model.id for model in await self._pool().served_models(org_id=None)} == {'shared-model', 'claude-x'}


class _Pools:
    def __init__(self, pool) -> None:
        self._pool = pool

    def get_pool(self):
        return self._pool


class _CountingPool:
    def __init__(self) -> None:
        self.asked: list[str | None] = []

    async def served_models(self, *, org_id: str | None) -> list[ServedModel]:
        self.asked.append(org_id)
        return [ServedModel(id=f'{org_id}-model', wire=Wire.OPENAI, multimodal=False)]


class TestTheCatalogIsCachedPerOrganisation:
    async def test_each_organisation_gets_its_own_list(self):
        catalog = ChatModelCatalog(pools=_Pools(_CountingPool()))  # type: ignore[arg-type]

        a = [m.id for m in await catalog.models(org_id=ORG_A)]
        b = [m.id for m in await catalog.models(org_id=ORG_B)]

        assert (a, b) == (['org-a-model'], ['org-b-model'])

    async def test_a_cached_list_is_not_served_to_another_organisation(self):
        pool = _CountingPool()
        catalog = ChatModelCatalog(pools=_Pools(pool))  # type: ignore[arg-type]

        await catalog.models(org_id=ORG_A)
        await catalog.models(org_id=ORG_A)
        await catalog.models(org_id=ORG_B)

        assert pool.asked == [ORG_A, ORG_B]


class TestOnlyThePortalMakesAnOwnConnection:
    async def test_a_static_entry_naming_an_owner_is_shared(self, tmp_path):
        path = tmp_path / 'backends.json'
        path.write_text(json.dumps([_backend('static', owner=ORG_B).model_dump(mode='json')]))
        provider = InferenceBackendProvider(path=str(path), registry=FakeRegistry(), pinned=_Pinned([]))

        (backend,) = await provider.load()

        assert backend.owner_org_id is None

    async def test_a_registered_node_is_shared(self):
        registered = SimpleNamespace(backend=_backend('reg', owner=ORG_B))
        provider = InferenceBackendProvider(path='', inline='', registry=FakeRegistry([registered]), pinned=_Pinned([]))

        (backend,) = await provider.load()

        assert backend.owner_org_id is None

    async def test_a_portal_row_is_its_organisations_and_only_its(self):
        provider = InferenceBackendProvider(
            path='', inline='', registry=FakeRegistry(), pinned=_Pinned([_backend('mine', owner=ORG_A)])
        )

        (backend,) = await provider.for_org(ORG_A)

        assert backend.owner_org_id == ORG_A
        assert await provider.for_org(ORG_B) == []
        assert await provider.load() == [], "an organisation's connection is not one of the operator's backends"


class TestTheRouterChecksTheOwnerItself:
    """Storage keeps each organisation's connections apart; the router checks again, so a list that ever
    carried another organisation's connection still could not route to it."""

    async def test_a_leaked_connection_of_another_organisation_is_never_a_candidate(self):
        class _Leaky(_Pinned):
            async def list_all(self, org_id: str):
                return [SimpleNamespace(node_id=b.id, enabled=True, backend=b) for b in self._backends]

        leaked = [_backend('b-own', owner=ORG_B, model='b-model'), _backend('a-own', owner=ORG_A, model='m')]
        provider = InferenceBackendProvider(path='', inline='', registry=FakeRegistry(), pinned=_Leaky(leaked))
        pool = InferenceBackendPool(provider=provider, drains=_Drains())  # type: ignore[arg-type]
        redis = FakeRedis()

        async def _redis() -> FakeRedis:
            return redis

        pool._get_redis = _redis  # type: ignore[method-assign]

        with pytest.raises(ModelNotAvailableError) as caught:
            await pool.acquire('ada', org_id=ORG_A, model='b-model')
        assert caught.value.available == ['m']
        assert [m.id for m in await pool.served_models(org_id=ORG_A)] == ['m']
