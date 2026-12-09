"""What a CLI receives from the group its person is in, or the group an admin put its app in."""

from __future__ import annotations

from datetime import datetime, timezone

from app.api.base_v1.schema.portal.group_entries import OrgGroupPackEntry
from app.api.base_v1.schema.portal.group_pack import OrgGroupPack
from app.api.base_v1.schema.portal.group_theme import GroupTheme
from app.db.sql.apps import AppsDB
from app.db.sql.group_entries import GroupEntriesDB
from app.db.sql.groups import GroupsDB
from app.db.sql.models.org_group import LOCAL_AND_CLOUD
from app.services.cloud.run_limits import RunLimits
from app.services.portal.default_group import DefaultGroup
from app.services.portal.run_limits_entry import RunLimitsEntry


class GroupPackService:
    """Builds the pack of enabled entries, model, theme and run limits a group gives a person or an app in it."""

    def __init__(
        self,
        *,
        groups: GroupsDB | None = None,
        entries: GroupEntriesDB | None = None,
        default_group: DefaultGroup | None = None,
        run_limits: RunLimits | None = None,
        apps: AppsDB | None = None,
    ) -> None:
        self._groups = groups or GroupsDB()
        self._entries = entries or GroupEntriesDB()
        self._default_group = default_group or DefaultGroup(groups=self._groups, entries=self._entries)
        self._run_limits = run_limits or RunLimits()
        self._apps = apps or AppsDB()

    async def get_my_group_pack(self, *, user_id: str, org_id: str | None = None) -> OrgGroupPack | None:
        """The full pack of entries for the group the user belongs to.

        A user in no group is put in their org's default one, which is
        created and seeded with the shipped agents the first time anyone
        asks. Done here rather than at signup so the orgs that already
        exist are covered too, and here rather than in
        `GroupModelService.model_for_user` because this path runs once per
        CLI start, not once per chat request.

        `org_id` is the organisation the session is in (token claim, else
        header, else first membership — `get_current_account`). A person in
        two organisations gets the pack for the one they are signed into.
        """
        summary = await self._default_group.ensure_for_user(user_id, org_id)
        if not summary:
            return None
        return await self.pack_for_group(summary.org_id, summary.id)

    async def get_app_group_pack(self, *, app_id: str, org_id: str) -> OrgGroupPack | None:
        """The pack of the group an admin put the app in; None for an app in no group."""
        group_id = await self._apps.group_of(org_id, app_id)
        return await self.pack_for_group(org_id, group_id) if group_id else None

    async def pack_for_group(self, org_id: str, group_id: str) -> OrgGroupPack | None:
        """The pack one group gives anybody in it; None for no such group."""
        group = await self._groups.get_group(org_id, group_id=group_id)
        if not group:
            return None

        entries = await self._entries.list_entries(org_id, group_id)
        return OrgGroupPack(
            group_id=group.id,
            group_name=group.name,
            fetched_at=datetime.now(timezone.utc),
            entries=[
                *(OrgGroupPackEntry.of(entry) for entry in entries if entry.enabled),
                RunLimitsEntry.of(await self._run_limits.effective(org_id)),
            ],
            default_model=group.default_model,
            theme=GroupTheme.from_column(group.theme),
            mode=group.mode or LOCAL_AND_CLOUD,
            allow_unchecked=bool(group.allow_unchecked),
            org_id=org_id,
        )
