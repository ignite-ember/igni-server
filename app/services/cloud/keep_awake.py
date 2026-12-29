"""Holding a workspace's VM awake: the window an app asks for, and the caps on it.

A Fleet VM sleeps when nothing needs it, and waking it takes seconds. An
app that will need its own VM, or the VM of one of its spaces, again soon
asks igni server to hold it awake: igni server keeps the deadline on the
producer's feed row, and the node agent enforces it.

**A window is bounded.** The platform's cap (`cloud.max_keep_awake_s`, an
hour by default) and the profile's own `keep_awake_max_s` (when it sets
one) bound what may be asked for; asking for more is refused, not silently
shortened. **Asking again extends it**: the later deadline is the one
kept. **Giving it up is the app's own**: `release` clears the window, and
the VM idles as it would without one.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.api.base_v1.schema.keep_awake import KeepAwakeProducer, KeepAwakeWindow, KeptAwake
from app.config import settings
from app.db.sql.models.app_space import SPACE
from app.db.sql.models.registered_client import APP
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.producer_feed import ProducerFeedDB
from app.db.sql.vm_profiles import VmProfilesDB
from app.security.producer import ProducerRef
from app.services.cloud.vm_profiles import VmProfiles


class KeepAwakeRefused(Exception):
    """The window may not be held: over a cap, or for a workspace that has none.

    The message says why, in words the caller can show.
    """

    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        """The HTTP status the refusal answers with."""
        self.detail = detail
        """Why it was refused."""


class KeepAwake:
    """The keep-awake windows of a producer, and the caps on them."""

    def __init__(self, *, db: ProducerFeedDB | None = None, profiles: VmProfiles | None = None) -> None:
        self._db = db or ProducerFeedDB()
        self._profiles = profiles or VmProfiles()

    async def hold(self, org_id: str, kind: str, producer_id: str, seconds: int) -> KeepAwakeWindow:
        """Hold this producer's VM awake for *seconds*; the later deadline is kept.

        Raises `KeepAwakeRefused` when the window may not be held: over a
        cap, or for a producer with no row on the feed (its VM may not exist).
        """
        cap = await self._cap(org_id, kind, producer_id)
        if seconds > cap:
            raise KeepAwakeRefused(422, f'a window of {seconds} s is over the cap of {cap} s')
        until = datetime.now(timezone.utc) + timedelta(seconds=seconds)
        async with self._db.keep_awake() as feed:
            row = await feed.hold(org_id, kind, producer_id, until)
            if row is None:
                raise KeepAwakeRefused(404, 'this workspace has no VM to hold awake')
            return KeepAwakeWindow(
                producer=KeepAwakeProducer(kind=kind, id=producer_id),
                keep_awake_until=row.keep_awake_until,
                seconds=self._left(row.keep_awake_until),
            )

    async def release(self, org_id: str, kind: str, producer_id: str) -> None:
        """Give the window up: the VM idles as it would without one."""
        async with self._db.keep_awake() as feed:
            await feed.release(org_id, kind, producer_id)

    async def window(self, org_id: str, kind: str, producer_id: str) -> KeepAwakeWindow | None:
        """The window this producer holds now; None when it holds none."""
        row = await self._db.keep_awake_of(org_id, kind, producer_id)
        if row is None or row.keep_awake_until is None:
            return None
        return KeepAwakeWindow(
            producer=KeepAwakeProducer(kind=kind, id=producer_id),
            keep_awake_until=row.keep_awake_until,
            seconds=self._left(row.keep_awake_until),
        )

    async def cap_of(self, org_id: str) -> int:
        """The longest window any workspace of this organisation may be held awake for."""
        return int(settings.cloud_vm.max_keep_awake_s)

    async def held(self, org_id: str) -> list[KeptAwake]:
        """Every workspace of the organisation that is held awake, with its window."""
        rows = await self._db.held_awake(org_id)
        names = await self._names(org_id, rows)
        out: list[KeptAwake] = []
        for row in rows:
            out.append(
                KeptAwake(
                    kind=row.producer_kind,
                    id=row.producer_id,
                    keep_awake_until=row.keep_awake_until,
                    seconds=self._left(row.keep_awake_until),
                    name=names.get((row.producer_kind, row.producer_id), row.producer_id),
                )
            )
        return out

    async def _cap(self, org_id: str, kind: str, producer_id: str) -> int:
        """The longest window this producer may be held awake for, in seconds.

        The platform's cap, or the profile's own when it sets one: the
        tighter of the two. A producer with no profile gets the platform's.
        """
        cap = settings.cloud_vm.max_keep_awake_s
        profile = await self._profile(org_id, kind, producer_id)
        if profile is not None and profile.keep_awake_max_s is not None:
            cap = min(cap, profile.keep_awake_max_s)
        return int(cap)

    async def _profile(self, org_id: str, kind: str, producer_id: str) -> VmProfile | None:
        """The profile this producer's VM gets, when it has one."""
        assigned = await self._profiles.assigned(org_id, ProducerRef(kind=kind, id=producer_id))
        if assigned is None:
            return await self._profiles.default(org_id)
        return await VmProfilesDB().get(org_id, assigned)

    async def _names(self, org_id: str, rows: list) -> dict[tuple[str, str], str]:
        """What each workspace is called, when igni server knows one."""
        from app.db.sql.apps import AppsDB  # noqa: PLC0415 — a cycle at import time
        from app.db.sql.spaces import SpacesDB  # noqa: PLC0415 — a cycle at import time

        apps = AppsDB()
        spaces = SpacesDB()
        out: dict[tuple[str, str], str] = {}
        for row in rows:
            if row.producer_kind == APP:
                app = await apps.get(org_id, row.producer_id)
                if app is not None:
                    out[(row.producer_kind, row.producer_id)] = app.app_id
            elif row.producer_kind == SPACE:
                space = await spaces.get(org_id, row.producer_id)
                if space is not None and space.external_id is not None:
                    out[(row.producer_kind, row.producer_id)] = space.external_id
        return out

    @staticmethod
    def _left(until: datetime | None) -> int:
        """The whole seconds the window has left; 0 when it has passed."""
        if until is None:
            return 0
        left = (until - datetime.now(timezone.utc)).total_seconds()
        return max(0, int(left))
