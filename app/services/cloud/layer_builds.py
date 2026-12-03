"""Profile layer builds the gateway reports, and what a refused one waits for (`docs/service-identity.md` §12.5)."""

from __future__ import annotations

from app.api.base_v1.schema.last_layer_build import LastLayerBuild
from app.api.base_v1.schema.layer_build_ack import LayerBuildAck
from app.api.base_v1.schema.layer_build_report import LayerBuildReport
from app.api.base_v1.schema.needed_privileged_path import NeededPrivilegedPath
from app.db.sql.models.vm_profile_build import VmProfileBuild
from app.db.sql.organizations import OrganizationDB
from app.db.sql.schemas.tenancy import OrganisationDetached
from app.db.sql.vm_profile_builds import VmProfileBuildsDB
from app.services.cloud.privileged_paths import PrivilegedPaths


class LayerBuilds:
    """Keeping each profile's last build, and reading it back with the paths still to approve."""

    def __init__(self, *, db: VmProfileBuildsDB | None = None, organizations: OrganizationDB | None = None) -> None:
        self._db = db or VmProfileBuildsDB()
        self._organizations = organizations or OrganizationDB()

    async def report(self, report: LayerBuildReport) -> LayerBuildAck:
        """Keep *report* as its profile's last build unless an equal or newer one is held; unknown ones are not kept."""
        recorded = False
        if await self._organizations.get_by_id(report.org_id) is not None:
            try:
                recorded = await self._db.keep(report)
            except OrganisationDetached:
                recorded = False
        return LayerBuildAck(layer_id=report.layer_id, at=report.at, recorded=recorded)

    @staticmethod
    def awaiting(build: VmProfileBuild, listed: list[str]) -> list[NeededPrivilegedPath]:
        """The paths a build refused for R5 needs that *listed* does not yet name."""
        if build.state != 'failed' or build.refused != 'R5':
            return []
        needed = [NeededPrivilegedPath.model_validate(entry) for entry in build.needs_privileged or []]
        return [entry for entry in needed if not PrivilegedPaths.covered(entry.path, listed)]

    @classmethod
    def last(cls, build: VmProfileBuild, listed: list[str]) -> LastLayerBuild:
        """*build* as the profile API serves it, given the profile's privileged paths *listed*."""
        served = LastLayerBuild.model_validate(build, from_attributes=True)
        return served.model_copy(update={'awaiting_approval': cls.awaiting(build, listed)})

    async def of_org(self, org_id: str) -> list[VmProfileBuild]:
        """Every last build the organisation's profiles have."""
        return await self._db.all(org_id)

    async def of_profile(self, org_id: str, profile_id: str) -> VmProfileBuild | None:
        return await self._db.get(org_id, profile_id)
