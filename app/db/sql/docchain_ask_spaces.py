"""Which further space raised each DocChain ask. See its model."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql.bind_chunks import chunks
from app.db.sql.models.docchain_ask_space import DocChainAskSpace
from app.db.sql.tenancy import TenantData

#: An ask waits at most 30 days (the most a group's `ttl_seconds` allows); a day more is margin.
KEPT_FOR = timedelta(days=31)


class DocChainAskSpacesDB(TenantData):
    async def record(self, org_id: str, slug: str, space_id: str) -> bool:
        """Record that `space_id` raised the ask `slug`; False when another space recorded it first.

        Recording it again is a no-op. Rows past `KEPT_FOR` are cleared as new ones come.
        """
        async with self.session_scope(org_id) as session:
            await session.execute(
                delete(DocChainAskSpace).where(DocChainAskSpace.recorded_at < datetime.now(timezone.utc) - KEPT_FOR)
            )
            await session.execute(
                insert(DocChainAskSpace)
                .values(slug=slug, space_id=space_id)
                .on_conflict_do_nothing(index_elements=['slug'])
            )
            held = await session.execute(select(DocChainAskSpace.space_id).where(DocChainAskSpace.slug == slug))
            return held.scalar_one() == space_id

    async def space_of(self, org_id: str, slug: str) -> str | None:
        """The further space that raised the ask `slug`, if one recorded it."""
        async with self.session_scope(org_id) as session:
            found = await session.execute(select(DocChainAskSpace.space_id).where(DocChainAskSpace.slug == slug))
            return found.scalar_one_or_none()

    async def forget_spaces(self, org_id: str, space_ids: list[str]) -> None:
        """These spaces are gone: what they recorded goes with them."""
        if not space_ids:
            return
        async with self.session_scope(org_id) as session:
            for part in chunks(space_ids):
                await session.execute(delete(DocChainAskSpace).where(DocChainAskSpace.space_id.in_(part)))
