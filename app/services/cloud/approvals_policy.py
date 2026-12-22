"""The approvals policy in effect in an app's VMs, its spaces' included.

igni-core `docs/design/sandbox-approvals.md`. One setting, the org admin's,
on the app; read for every pack, so a change reaches every VM of the app at
its next poll.
"""

from __future__ import annotations

from typing import cast

from fastapi import HTTPException, status

from app.api.base_v1.schema.approvals import AppApprovals, PackApprovals
from app.db.sql.apps import AppsDB
from app.db.sql.models.org_app import ApprovalsMode, ASK, UserModeLimit, USERS_ASK
from app.db.sql.models.registered_client import APP
from app.security.producer import ProducerCaller


def _mode(value: str) -> ApprovalsMode:
    """A stored policy, which the column's check constraint keeps to the three."""
    return cast(ApprovalsMode, value)


class ApprovalsPolicy:
    """Reads the approvals policy of an app's VMs."""

    def __init__(self, *, apps: AppsDB | None = None) -> None:
        self._apps = apps or AppsDB()

    async def for_pack(self, caller: ProducerCaller) -> PackApprovals | None:
        """The claim for the pack *caller* (an app or one of its spaces) gets; None while it asks."""
        app_id = caller.app_id or caller.id
        app = await self._apps.get(str(caller.org_id), app_id)
        if app is None or app.approvals == ASK:
            return None
        return PackApprovals(mode=_mode(app.approvals), set_on=f'app {app_id}')

    async def user_mode_limit(self, caller: ProducerCaller) -> UserModeLimit:
        """The loosest mode the people using *caller*'s app may switch to; Ask for an app not found."""
        app = await self._apps.get(str(caller.org_id), caller.app_id or caller.id)
        return cast(UserModeLimit, app.user_mode_limit) if app is not None else USERS_ASK

    async def app(self, caller: ProducerCaller, app_id: str) -> AppApprovals:
        """The app's own policy, read by the app."""
        if caller.kind != APP or caller.id != app_id or not caller.org_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail='Only the app itself reads its approvals')
        app = await self._apps.get(caller.org_id, app_id)
        if app is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='No such app')
        return AppApprovals(approvals=_mode(app.approvals))
