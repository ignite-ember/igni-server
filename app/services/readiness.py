"""Whether this process can actually serve a request.

Lifted out of the `/ready` route, which had grown the dependency probes,
a saturation-versus-outage decision and the dependency gauge into a
single handler.

Two dependencies: Postgres and Redis, the stores everything here reads.
A third, the customer's key service (`kms`), is reported when
SECRET_KMS_PROVIDER is set but never drains: every replica shares it, so
an outage would take them all out at once, sign-ins and chats included,
while only stored secrets not in memory need it.
The probes for the document graph and the embedder are gone with the
clients they belonged to — nothing in this server queried either, both
live in igni__docchain, and an embedder outage could drain every API
replica for a feature this process did not serve.

Which states drain an instance, and why only `unavailable` does, is
recorded on `DependencyState.is_draining`.
"""

from __future__ import annotations

import asyncio
from enum import StrEnum
import logging

from pydantic import BaseModel
import redis.asyncio as aioredis

from app.config import settings
from app.db.sql import PoolTimeout, SQLAlchemySessionManager
from app.monitoring import set_dependency
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.factory import configured_provider, key_service
from app.services.secrets.off_loop import off_loop

logger = logging.getLogger(__name__)

#: How long a key-service answer stands: `/ready` is polled every few
#: seconds, and a wrap per poll would be a KMS call per poll.
KMS_CHECK_SECONDS = 60.0

#: The last key-service answer and when it was had.
_kms_answer: tuple[float, DependencyCheck] | None = None

#: How long `/ready` waits for a database connection. Deliberately
#: shorter than `DB_POOL_TIMEOUT`: the check has to return before a
#: queueing request would, or it cannot tell "saturated" from "gone".
#: Well under the probe timeout in every artefact we ship (10s in the
#: chart).
READY_DB_TIMEOUT = 2.0

#: How long `/ready` waits for the key service, for the same reason: a
#: probe that times out drains the instance whatever the answer says.
READY_KMS_TIMEOUT = 2.0

#: Reported and in the gauge, but no reason to take an instance out of rotation.
REPORTED_ONLY = frozenset({'kms'})


class DependencyState(StrEnum):
    """How a dependency says whether it can be used right now.

    The checks used to be a `dict[str, str]` whose values carried the
    state as prose, and the readiness decision was
    `startswith('unavailable')` over those strings — a dependency that
    ever reported something like `'unavailable_but_fine'` would have
    pulled the pod out of rotation. The states are named here instead,
    and `DependencyCheck.wire` renders the published string.
    """

    OK = 'ok'
    BUSY = 'busy'
    UNAVAILABLE = 'unavailable'

    @property
    def is_draining(self) -> bool:
        """Whether this state should take the instance out of rotation.

        Only `unavailable`. `busy` means the pool is saturated: the
        instance is working, and removing a working replica from a load
        balancer is the one action guaranteed to make a capacity problem
        worse, because its traffic lands on the sibling about to
        saturate too.
        """
        return self is DependencyState.UNAVAILABLE


class DependencyCheck(BaseModel):
    """One dependency's answer, and the reason when there is one."""

    state: DependencyState
    #: Never an exception *message* — a connection error carries the
    #: host, the port and sometimes the user, and `/ready` is reachable
    #: by whoever can reach the API. Exception types only.
    reason: str | None = None

    @property
    def wire(self) -> str:
        """The string `/ready` publishes for this check.

        Unchanged on purpose: `/ready` is parsed by load balancers and by
        the Helm chart's probes, and its body is a contract with things
        outside this repository.
        """
        return self.state.value if self.reason is None else f'{self.state.value}: {self.reason}'

    @classmethod
    def unavailable(cls, exc: BaseException) -> DependencyCheck:
        """The failure answer: the exception's *type*, never its message."""
        return cls(state=DependencyState.UNAVAILABLE, reason=type(exc).__name__)


class LivenessReport(BaseModel):
    """The `/health` body. Says nothing about dependencies, on purpose."""

    status: str


class VersionReport(BaseModel):
    """The `/version` body."""

    version: str


class ReadinessReport(BaseModel):
    """The `/ready` body.

    `checks` stays a plain `dict[str, str]` — `postgres`, `redis` and, when
    one is configured, `kms` — because its values are the published strings. The states behind them
    are typed; this is the rendering.
    """

    status: str
    checks: dict[str, str]

    @property
    def ready(self) -> bool:
        return self.status == 'ready'


class ReadinessProbe:
    """Asks each dependency the cheapest question that proves it answers."""

    def __init__(self, *, db: SQLAlchemySessionManager | None = None) -> None:
        self._db = db or SQLAlchemySessionManager()

    async def postgres(self) -> DependencyCheck:
        """`SELECT 1`, with saturation told apart from an outage.

        A timeout while the pool is full is `busy` and stays ready; the
        same timeout with the pool *not* full means nothing is answering.
        F116.
        """
        try:
            await asyncio.wait_for(self._db.ping(), timeout=READY_DB_TIMEOUT)
        except (TimeoutError, asyncio.TimeoutError, PoolTimeout):
            status_now = SQLAlchemySessionManager.pool_status()
            if status_now is not None and status_now[0] >= status_now[1]:
                return DependencyCheck(
                    state=DependencyState.BUSY,
                    reason=f'connection pool saturated ({status_now[0]}/{status_now[1]})',
                )
            return DependencyCheck(state=DependencyState.UNAVAILABLE, reason='TimeoutError')
        except Exception as exc:  # noqa: BLE001 — the type is the payload
            return DependencyCheck.unavailable(exc)
        return DependencyCheck(state=DependencyState.OK)

    async def redis(self) -> DependencyCheck:
        try:
            client = aioredis.from_url(settings.redis_url)
            try:
                await client.ping()
            finally:
                await client.aclose()
        except Exception as exc:  # noqa: BLE001
            return DependencyCheck.unavailable(exc)
        return DependencyCheck(state=DependencyState.OK)

    async def kms(self) -> DependencyCheck:
        """A wrap and unwrap of a throwaway key, at most once a minute.

        Only asked when SECRET_KMS_PROVIDER is set. While it is down, stored
        secrets cannot be written, nor read once their data keys leave memory.
        """
        global _kms_answer
        now = asyncio.get_running_loop().time()
        if _kms_answer is not None and now - _kms_answer[0] < KMS_CHECK_SECONDS:
            return _kms_answer[1]
        try:
            async with asyncio.timeout(READY_KMS_TIMEOUT):
                came_back = await off_loop(self._wraps_and_unwraps)
            answer = (
                DependencyCheck(state=DependencyState.OK)
                if came_back
                else DependencyCheck(state=DependencyState.UNAVAILABLE, reason='unwrap returned another key')
            )
        except Exception as exc:  # noqa: BLE001 — the type is the payload
            answer = DependencyCheck.unavailable(exc)
        _kms_answer = (now, answer)
        return answer

    @staticmethod
    def _wraps_and_unwraps() -> bool:
        service = key_service()
        if service is None:
            raise KmsUnavailable('SECRET_KMS_PROVIDER is not set')
        probe = b'igni-ready-probe-0123456789abcdef'
        wrapped = service.wrap(probe)
        return service.unwrap(key_id=wrapped.key_id, wrapped=wrapped.wrapped) == probe

    async def run(self) -> ReadinessReport:
        """Every probe, the gauge, and the verdict.

        Probes run in the order they are published, which is also the
        order of the dict `/ready` returns.
        """
        checks = {
            'postgres': await self.postgres(),
            'redis': await self.redis(),
        }
        try:
            kms_configured = configured_provider() is not None
        except Exception:  # noqa: BLE001 — a misnamed provider is unavailable, not unknown
            kms_configured = True
        if kms_configured:
            checks['kms'] = await self.kms()

        # The gauge mirrors this check rather than running its own: two
        # health checks that can disagree is a support conversation
        # nobody wins. It is therefore only as fresh as the last probe.
        #
        # `busy` counts as up. Postgres answered the last time anything
        # got through to it; what is exhausted is this process's pool,
        # and a dependency gauge reading 0 would send an operator to the
        # database.
        for dependency, check in checks.items():
            set_dependency(dependency, not check.state.is_draining)

        ready = not any(check.state.is_draining for name, check in checks.items() if name not in REPORTED_ONLY)
        return ReadinessReport(
            status='ready' if ready else 'not ready',
            checks={name: check.wire for name, check in checks.items()},
        )
