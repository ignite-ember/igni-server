"""An organisation's limits on a turn, as the settings entry that carries them to igni.

igni deep-merges a pack's enabled `settings` entries into its `Settings`
in order, so this entry, last, sets the `limits` block of every session in
the group: a group's own settings cannot loosen it, and neither can the
person's local configuration, which the group policy tier sits above.
"""

from __future__ import annotations

from app.api.base_v1.schema.portal.group_entries import OrgGroupPackEntry
from app.api.base_v1.schema.run_limits import EffectiveRunLimits, RunLimitsSettings


class RunLimitsEntry:
    """Builds the pack's `run-limits` settings entry."""

    NAME = 'run-limits'

    @classmethod
    def of(cls, limits: EffectiveRunLimits) -> OrgGroupPackEntry:
        return OrgGroupPackEntry(
            kind='settings',
            entry_name=cls.NAME,
            content=RunLimitsSettings(limits=limits).model_dump_json(),
            content_type='json',
            enabled=True,
        )
