"""The limits on an agent's turn: the server's defaults, and an organisation's own in their place.

An organisation's value replaces the server's, field by field; unset, the
server's applies, and the server's unset value is igni's default. What an
organisation's sessions get reaches igni in their group pack (`RunLimitsEntry`).
"""

from __future__ import annotations

from app.api.base_v1.schema.run_limits import EffectiveRunLimits, RunCapsResponse, RunLimitsBody, RunQuotaResponse
from app.db.sql.models.run_limits import OrgRunQuota, PlatformRunCaps
from app.db.sql.run_limits import RunLimitsDB
from app.db.sql.user import UserDB


class RunLimits:
    """The server's default limits on a turn and each organisation's own."""

    def __init__(self, *, db: RunLimitsDB | None = None, users: UserDB | None = None) -> None:
        self._db = db or RunLimitsDB()
        self._users = users or UserDB()

    async def caps(self) -> RunCapsResponse:
        row = await self._db.caps()
        if row is None:
            return RunCapsResponse()
        own = self._values(row)
        return RunCapsResponse(
            **own.model_dump(),
            effective=EffectiveRunLimits().overridden(own),
            updated_by=await self._address(row.updated_by_user_id),
            updated_at=row.updated_at,
        )

    async def set_caps(self, body: RunLimitsBody, *, by_user_id: str) -> RunCapsResponse:
        await self._db.put_caps(PlatformRunCaps(**body.model_dump(), updated_by_user_id=by_user_id))
        return await self.caps()

    async def quota(self, org_id: str) -> RunQuotaResponse:
        defaults = await self.caps()
        row = await self._db.quota(org_id)
        own = self._values(row) if row else RunLimitsBody()
        return RunQuotaResponse(
            **own.model_dump(),
            org_id=org_id,
            defaults=defaults,
            effective=defaults.effective.overridden(own),
            updated_by=await self._address(row.updated_by_user_id) if row else None,
            updated_at=row.updated_at if row else None,
        )

    async def set_quota(self, org_id: str, body: RunLimitsBody, *, by_user_id: str) -> RunQuotaResponse:
        await self._db.put_quota(OrgRunQuota(org_id=org_id, **body.model_dump(), updated_by_user_id=by_user_id))
        return await self.quota(org_id)

    async def effective(self, org_id: str) -> EffectiveRunLimits:
        """What a turn in this organisation runs under."""
        return (await self.quota(org_id)).effective

    @staticmethod
    def _values(row: PlatformRunCaps | OrgRunQuota) -> RunLimitsBody:
        return RunLimitsBody(
            max_tool_calls=row.max_tool_calls,
            max_turn_seconds=row.max_turn_seconds,
            max_turn_tokens=row.max_turn_tokens,
            detect_loops=row.detect_loops,
        )

    async def _address(self, user_id: str | None) -> str | None:
        """Who changed the limits, as the portal names them."""
        user = await self._users.get_by_user_id(user_id) if user_id else None
        return str(user.email) if user and user.email else None
