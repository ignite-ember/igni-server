"""Each profile's last layer build, in the organisation's own database."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.api.base_v1.schema.layer_build_report import LayerBuildReport
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.models.vm_profile_build import VmProfileBuild
from app.db.sql.tenancy import TenantData


class VmProfileBuildsDB(TenantData):
    """The latest build per profile; a report replaces it only when it was made later."""

    async def keep(self, report: LayerBuildReport) -> bool:
        """Store *report* unless the profile is gone or holds one made at the same moment or later."""
        values = {
            'layer_id': report.layer_id,
            'packages_version': report.packages_version,
            'state': report.state,
            'at': report.at,
            'node': report.node,
            'refused': report.refused,
            'dropped': report.dropped,
            'privileged_paths': report.privileged_paths,
            'needs_privileged': [needed.model_dump() for needed in report.needs_privileged],
            'reason': report.reason,
            'started_at': report.started_at,
            'step': report.step,
            'received_at': datetime.now(timezone.utc),
        }
        async with self.session_scope(report.org_id) as session:
            if await session.get(VmProfile, report.profile_id) is None:
                return False
            new = insert(VmProfileBuild).values(profile_id=report.profile_id, **values)
            statement = new.on_conflict_do_update(
                index_elements=[VmProfileBuild.profile_id], set_=values, where=VmProfileBuild.at < new.excluded.at
            ).returning(VmProfileBuild.profile_id)
            return (await session.execute(statement)).first() is not None

    async def all(self, org_id: str) -> list[VmProfileBuild]:
        async with self.session_scope(org_id) as session:
            return list((await session.execute(select(VmProfileBuild))).scalars().all())

    async def get(self, org_id: str, profile_id: str) -> VmProfileBuild | None:
        async with self.session_scope(org_id) as session:
            return await session.get(VmProfileBuild, profile_id)
