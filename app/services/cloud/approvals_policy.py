"""The approvals policy in effect in an app's or a space's VM, and the app setting a space's.

igni-core `docs/design/sandbox-approvals.md`. The org admin's policy on the
app is the ceiling: a space's own is the stricter of its own and its app's,
read afresh for every pack, so tightening the app tightens every space at once.
"""

from __future__ import annotations

from typing import cast

from fastapi import HTTPException, status

from app.api.base_v1.schema.approvals import AppApprovals, PackApprovals, SpaceApprovals
from app.db.sql.apps import AppsDB
from app.db.sql.models.app_space import AppSpace, SPACE
from app.db.sql.models.org_app import ApprovalsMode, ASK, OrgApp
from app.db.sql.models.registered_client import APP
from app.db.sql.spaces import SpacesDB
from app.security.producer import ProducerCaller


def _mode(value: str) -> ApprovalsMode:
    """A stored policy, which the column's check constraint keeps to the three."""
    return cast(ApprovalsMode, value)


#: Strictest first, as igni ranks the modes they apply: dontAsk < default < bypassPermissions.
_RANK: dict[str, int] = {'rules': 0, 'ask': 1, 'sandbox': 2}


class ApprovalsPolicy:
    """Reads and sets the approvals policy of an app's VMs."""

    def __init__(self, *, apps: AppsDB | None = None, spaces: SpacesDB | None = None) -> None:
        self._apps = apps or AppsDB()
        self._spaces = spaces or SpacesDB()

    @staticmethod
    def stricter(app: str, space: str | None) -> ApprovalsMode:
        """The policy a space's VM runs with: its own when set and no looser than its app's."""
        if space is None or _RANK[space] > _RANK[app]:
            return _mode(app)
        return _mode(space)

    @staticmethod
    def is_looser(wanted: str, than: str) -> bool:
        return _RANK[wanted] > _RANK[than]

    async def for_pack(self, caller: ProducerCaller) -> PackApprovals | None:
        """The claim for the pack *caller* (an app or one of its spaces) gets; None while it asks."""
        org_id = str(caller.org_id)
        app_id = caller.app_id or caller.id
        app = await self._apps.get(org_id, app_id)
        if app is None:
            return None
        mode: str = app.approvals
        set_on = f'app {app_id}'
        if caller.kind == SPACE:
            space = await self._spaces.get(org_id, caller.id)
            own = space.approvals if space is not None else None
            mode = self.stricter(app.approvals, own)
            if own is not None and mode == own:
                set_on = f'space {caller.id} of app {app_id}'
        if mode == ASK:
            return None
        return PackApprovals(mode=_mode(mode), set_on=set_on, guard_wait_seconds=app.approvals_guard_wait_s)

    async def app(self, caller: ProducerCaller, app_id: str) -> AppApprovals:
        """The app's own policy, read by the app."""
        found = await self._own_app(caller, app_id)
        return AppApprovals(approvals=_mode(found.approvals), guard_wait_seconds=found.approvals_guard_wait_s)

    async def space(self, caller: ProducerCaller, app_id: str, external_id: str) -> SpaceApprovals:
        app = await self._own_app(caller, app_id)
        return self._view(app, await self._found(str(caller.org_id), app_id, external_id))

    async def set_space(
        self, caller: ProducerCaller, app_id: str, external_id: str, approvals: ApprovalsMode | None
    ) -> tuple[SpaceApprovals, AppSpace, str | None]:
        """Set a space's own policy; a 403 for one looser than the app's. Returns it, the space, and what it was."""
        app = await self._own_app(caller, app_id)
        org_id = str(caller.org_id)
        space = await self._found(org_id, app_id, external_id)
        if approvals is not None and self.is_looser(approvals, app.approvals):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"A space's approvals cannot be looser than its app's ({app.approvals}), "
                    'which an org admin sets on the app'
                ),
            )
        was = space.approvals
        await self._spaces.set_approvals(org_id, space.id, approvals)
        space.approvals = approvals
        return self._view(app, space), space, was

    def _view(self, app: OrgApp, space: AppSpace) -> SpaceApprovals:
        return SpaceApprovals(
            approvals=_mode(space.approvals) if space.approvals is not None else None,
            app_approvals=_mode(app.approvals),
            effective=self.stricter(app.approvals, space.approvals),
            guard_wait_seconds=app.approvals_guard_wait_s,
        )

    async def _own_app(self, caller: ProducerCaller, app_id: str) -> OrgApp:
        if caller.kind != APP or caller.id != app_id or not caller.org_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='Only the app itself reads its approvals')
        app = await self._apps.get(caller.org_id, app_id)
        if app is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such app')
        return app

    async def _found(self, org_id: str, app_id: str, external_id: str) -> AppSpace:
        found = await self._spaces.by_external(org_id, app_id, external_id)
        if found is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such space')
        return found
