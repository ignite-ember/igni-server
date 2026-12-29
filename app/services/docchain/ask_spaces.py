"""Which further space raised a DocChain ask, so a decision on it wakes that space (SRV-6).

DocChain's watch event names the ask and the people to tell (igni's watch reads `field:started_by`), never where the
ask was raised. igni in a person's further space records each ask it publishes, with the space's own session, before
the ask can be decided (`PUT /v1/me/docchain-asks/{slug}`). A decision then wakes that space for its person. An ask
from the person's desktop or default VM, one no space recorded, or one whose space is gone wakes the person, as before.
"""

from __future__ import annotations

from app.db.sql.docchain_ask_spaces import DocChainAskSpacesDB
from app.db.sql.person_spaces import PersonSpacesDB
from app.security.producer import ProducerCaller


class AskRecordedElsewhere(Exception):
    """Another space recorded this ask first; the first to record an ask keeps it."""


class AskSpaces:
    def __init__(self, db: DocChainAskSpacesDB | None = None, spaces: PersonSpacesDB | None = None) -> None:
        self._db = db or DocChainAskSpacesDB()
        self._spaces = spaces or PersonSpacesDB()

    async def record(self, caller: ProducerCaller, slug: str) -> None:
        """The calling further space raised the ask `slug`. Again is a no-op; `AskRecordedElsewhere` for another's."""
        if caller.org_id is None or caller.space_id is None:
            raise ValueError("only a person's further space records its asks")
        if not await self._db.record(caller.org_id, slug, caller.space_id):
            raise AskRecordedElsewhere()

    async def space_to_wake(self, org_id: str, slug: str, user_id: str) -> str | None:
        """The further space of `user_id`'s that raised the ask `slug`, while it is still theirs; else None."""
        space_id = await self._db.space_of(org_id, slug)
        if space_id is None:
            return None
        space = await self._spaces.get(org_id, user_id, space_id)
        return space_id if space is not None and not space.is_default else None
