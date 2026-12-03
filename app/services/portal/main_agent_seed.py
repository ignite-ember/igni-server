"""The main agent every group holds: igni itself, as igni ships it.

``default_group_agents/igni.md`` is core's ``main_agent.md`` byte for byte
under a frontmatter of its own. A new group is created holding it, an
existing one got it from tenant migration t0040, and "reset to default"
puts this text back.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from app.db.sql.schemas.group import EntryCreate, EntryPatch
from app.services.portal.entry_kinds import ALLOWED_CONTENT_TYPE

MAIN_AGENT_NAME = 'igni'
MAIN_AGENT_FILE = Path(__file__).parent / 'default_group_agents' / f'{MAIN_AGENT_NAME}.md'


@dataclass(frozen=True)
class MainAgentSeed:
    """The shipped main agent, read from the file it is vendored in."""

    path: Path = MAIN_AGENT_FILE

    def content(self) -> str:
        """The shipped text: frontmatter, then core's prompt."""
        return self.path.read_text(encoding='utf-8')

    def entry_create(self) -> EntryCreate:
        """The main entry as a new group is created holding it."""
        return EntryCreate(
            kind='agents',
            entry_name=MAIN_AGENT_NAME,
            content=self.content(),
            content_type=ALLOWED_CONTENT_TYPE['agents'],
            enabled=True,
            is_main=True,
        )

    def reset_patch(self) -> EntryPatch:
        """What "reset to default" writes: the shipped text, on, no model, every agent."""
        return EntryPatch(content=self.content(), enabled=True, model=None, specialists=None)
