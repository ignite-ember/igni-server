"""An organisation's awake allowance: the super admin's ceiling, the organisation's own, and the server's default."""

from __future__ import annotations

from datetime import date, datetime, timezone

from app.api.base_v1.schema.vm_profiles import OrgOwnAwakeBody, OrgVmQuotaBody, OrgVmQuotaResponse, ServerAwakeAllowance
from app.db.sql.awake_allowance import AwakeAllowanceDB
from app.db.sql.models.org_vm_quota import OrgVmQuota
from app.db.sql.vm_profiles import OrgVmQuotaDB
from app.services.cloud.awake_allowance import AwakeAllowance


class AboveTheCeiling(ValueError):
    """An organisation's own allowance above what the super admin allows it."""


class VmQuotas:
    """Kept, shown to the organisation's admins, and enforced through `AwakeAllowance`."""

    def __init__(
        self,
        *,
        db: OrgVmQuotaDB | None = None,
        allowances: AwakeAllowanceDB | None = None,
        enforcement: AwakeAllowance | None = None,
    ) -> None:
        self._db = db or OrgVmQuotaDB()
        self._allowances = allowances or AwakeAllowanceDB()
        self._enforcement = enforcement or AwakeAllowance()

    async def get(self, org_id: str, *, today: date | None = None) -> OrgVmQuotaResponse:
        row = await self._db.get(org_id)
        default = await self._enforcement.server_default()
        month = AwakeAllowance.month_of(today or datetime.now(timezone.utc).date())
        return OrgVmQuotaResponse(
            org_id=org_id,
            awake_vm_seconds_per_month=row.awake_vm_seconds_per_month if row else None,
            own_awake_vm_seconds_per_month=row.own_awake_vm_seconds_per_month if row else None,
            server_default_vm_seconds_per_month=default,
            effective_vm_seconds_per_month=AwakeAllowance.effective(row, default),
            exhausted=bool(row and row.exhausted_month == month),
            updated_at=row.updated_at if row else None,
        )

    async def set(self, org_id: str, body: OrgVmQuotaBody, *, by_user_id: str) -> OrgVmQuotaResponse:
        """The super admin's ceiling; the organisation's own stays, enforced under the new ceiling."""
        await self._db.put(
            OrgVmQuota(
                org_id=org_id,
                awake_vm_seconds_per_month=body.awake_vm_seconds_per_month,
                updated_by_user_id=by_user_id,
            )
        )
        return await self._rechecked(org_id)

    async def set_own(self, org_id: str, body: OrgOwnAwakeBody) -> OrgVmQuotaResponse:
        """The organisation's admins': at most the ceiling (or the server's default)."""
        current = await self.get(org_id)
        ceiling = (
            current.awake_vm_seconds_per_month
            if current.awake_vm_seconds_per_month is not None
            else current.server_default_vm_seconds_per_month
        )
        own = body.own_awake_vm_seconds_per_month
        if own is not None and ceiling is not None and own > ceiling:
            raise AboveTheCeiling(f'at most {ceiling} VM-seconds a month: the most this organisation is allowed')
        await self._allowances.put_own(org_id, own)
        return await self._rechecked(org_id)

    async def server_default(self) -> ServerAwakeAllowance:
        row = await self._allowances.server_default()
        return ServerAwakeAllowance(
            awake_vm_seconds_per_month=row.awake_vm_seconds_per_month if row else None,
            updated_at=row.updated_at if row else None,
        )

    async def set_server_default(self, body: ServerAwakeAllowance) -> ServerAwakeAllowance:
        """Applies at once to every organisation without a ceiling of its own."""
        await self._allowances.put_server_default(body.awake_vm_seconds_per_month)
        quotas = {row.org_id: row for row in await self._db.all()}
        await self._enforcement.check_all(quotas, today=datetime.now(timezone.utc).date())
        return await self.server_default()

    async def _rechecked(self, org_id: str) -> OrgVmQuotaResponse:
        today = datetime.now(timezone.utc).date()
        await self._enforcement.check(org_id, await self._db.get(org_id), today=today)
        return await self.get(org_id, today=today)
