"""Every further space of an organisation's people, and erasing one, for its admins (`docs/service-identity.md` §17.8).

The profile a space runs on, whether it is active and whether a legal hold
covers it are what the producers feed says of it (§11.3): the one place
they are worked out, for the whole organisation at a time.
"""

from __future__ import annotations

from app.api.base_v1.schema.person_spaces import OrganisationSpace, OrganisationSpaces, SpaceOwner, SpaceProfileRef
from app.db.sql.models.app_space import AppSpace, SPACE
from app.db.sql.models.producer_feed import ProducerFeedEntry
from app.db.sql.person_spaces import PersonSpacesDB
from app.db.sql.producer_feed import ProducerFeedDB
from app.db.sql.user import UserDB
from app.db.sql.vm_credentials import VmCredentialsDB
from app.services.cloud.person_space_errors import NobodysSpace, PersonsDefaultSpaceKept
from app.services.cloud.producer_feed import ProducerFeed
from app.services.cloud.spaces import Spaces


class PeoplesSpaces:
    def __init__(
        self,
        *,
        db: PersonSpacesDB | None = None,
        feed: ProducerFeed | None = None,
        feed_rows: ProducerFeedDB | None = None,
        credentials: VmCredentialsDB | None = None,
        users: UserDB | None = None,
        spaces: Spaces | None = None,
    ) -> None:
        self._db = db or PersonSpacesDB()
        self._feed = feed or ProducerFeed()
        self._feed_rows = feed_rows or ProducerFeedDB()
        self._credentials = credentials or VmCredentialsDB()
        self._users = users or UserDB()
        self._spaces = spaces or Spaces()

    async def listed(self, org_id: str) -> OrganisationSpaces:
        """Every further space, by its owner's address, then its name."""
        found = await self._views(org_id, await self._db.further(org_id, None))
        found.sort(key=lambda s: ((s.owner.email or s.owner.id).casefold(), s.name.casefold(), s.id))
        return OrganisationSpaces(org_id=org_id, spaces=found)

    async def erase(self, org_id: str, space_id: str) -> OrganisationSpace:
        """One goes as if its person had deleted it: credentials stop, events are dropped, its VM is erased.

        `NobodysSpace`; `PersonsDefaultSpaceKept`. Under a legal hold on
        its person the space is gone at once and its data waits (§18.2).
        """
        row = await self._db.by_id(org_id, space_id)
        if row is None:
            raise NobodysSpace()
        if row.is_default:
            raise PersonsDefaultSpaceKept()
        views = await self._views(org_id, [row])
        if not views:
            raise NobodysSpace()
        await self._spaces.forget(org_id, [row.id])
        # Now, not at the gateway's next read: the erasure is scheduled, and in the trail, as this answers.
        await self._feed.drain()
        return views[0]

    async def _views(self, org_id: str, rows: list[AppSpace]) -> list[OrganisationSpace]:
        """These spaces as the feed has them now. One the feed has removed — its person gone — is left out."""
        if not rows:
            return []
        await self._feed.drain()
        ids = [row.id for row in rows]
        fed = await self._feed_rows.live(org_id, SPACE, ids)
        used = await self._credentials.last_used(org_id, SPACE, ids)
        owners = await self._owners(rows)
        return [
            OrganisationSpace(
                id=row.id,
                name=row.name or '',
                owner=owners[row.owner_user_id or ''],
                profile=self._profile(fed[row.id]),
                active=fed[row.id].active,
                legal_hold=fed[row.id].legal_hold,
                created_at=row.created_at,
                last_used_at=max((at for at in (row.last_used_at, used.get(row.id)) if at is not None), default=None),
            )
            for row in rows
            if row.id in fed
        ]

    async def _owners(self, rows: list[AppSpace]) -> dict[str, SpaceOwner]:
        ids = sorted({row.owner_user_id or '' for row in rows})
        known = {str(user.user_id): user for user in await self._users.by_user_ids(ids)}
        return {
            user_id: SpaceOwner(
                id=user_id,
                email=str(known[user_id].email) if user_id in known else None,
                full_name=known[user_id].full_name if user_id in known else None,
            )
            for user_id in ids
        }

    @staticmethod
    def _profile(row: ProducerFeedEntry) -> SpaceProfileRef:
        profile = row.vm_profile or {}
        return SpaceProfileRef(id=str(profile.get('profile_id') or ''), name=str(profile.get('profile_name') or ''))
