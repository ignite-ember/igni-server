"""One transaction on one organisation's group aggregate.

A group owns rows in several tables, each with its own class
(`GroupMembersDB`, `GroupEntriesDB`, `GroupExtensionsDB`, `GroupApprovalsDB`). A change that
reaches more than one of them has to happen in one transaction, so those
classes take the caller's session for that part of their work.
`GroupTransaction` is the one place that hands it to them: the classes
that decide what a change means (`GroupsDB`, `GroupPersonErasureDB`) say
it in terms of the transaction, never of a raw session.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime

from sqlalchemy import ColumnElement, func, insert, literal, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql.group_approvals import GroupApprovalsDB
from app.db.sql.group_entries import GroupEntriesDB
from app.db.sql.group_extensions import GroupExtensionsDB
from app.db.sql.group_members import GroupMembersDB
from app.db.sql.models.named_secret import GROUP_SCOPE
from app.db.sql.models.org_group import OrgGroup
from app.db.sql.models.org_group_vm_profile import OrgGroupVmProfile
from app.db.sql.schemas.group import GroupNameTaken, GroupTally
from app.db.sql.secret_levels import SecretLevelsDB
from app.db.sql.tenancy import TenantScoped, TenantSessions


class GroupTransaction:
    """The groups of one organisation, and what they own, inside one open transaction."""

    def __init__(
        self,
        session: AsyncSession,
        *,
        org_id: str,
        members: GroupMembersDB,
        entries: GroupEntriesDB,
        extensions: GroupExtensionsDB,
        approvals: GroupApprovalsDB,
    ) -> None:
        self._session = session
        self._org_id = org_id
        self._members = members
        self._entries = entries
        self._extensions = extensions
        self._approvals = approvals

    # ── The groups themselves ───────────────────────────────────────

    async def count(self) -> int:
        result = await self._session.execute(select(func.count(OrgGroup.id)).where(OrgGroup.org_id == self._org_id))
        return result.scalar() or 0

    async def page(self, *, offset: int, limit: int | None) -> list[OrgGroup]:
        """Oldest first. An `offset` of 0 and a `limit` of 0 or None are not applied."""
        query = select(OrgGroup).where(OrgGroup.org_id == self._org_id).order_by(OrgGroup.created_at)
        if offset:
            query = query.offset(offset)
        if limit:
            query = query.limit(limit)
        return list((await self._session.execute(query)).scalars().all())

    async def group(self, *, group_id: str) -> OrgGroup | None:
        return await self._first(OrgGroup.id == group_id)

    async def group_named(self, *, name: str) -> OrgGroup | None:
        return await self._first(OrgGroup.name == name)

    async def add(self, group: OrgGroup) -> None:
        """Write the new group, answering a duplicate name as `GroupNameTaken` and anything else as itself."""
        self._session.add(group)
        try:
            await self._session.flush()
        except IntegrityError as exc:
            if not GroupNameTaken.raised_by(exc):
                raise
            raise GroupNameTaken(group.name) from exc

    async def remove(self, group: OrgGroup) -> None:
        """Delete the group, and its secrets with it."""
        for statement in SecretLevelsDB.forgetting(GROUP_SCOPE, [group.id]):
            await self._session.execute(statement)
        await self._session.delete(group)
        await self._session.flush()

    async def flush(self) -> None:
        await self._session.flush()

    # ── What the groups own ─────────────────────────────────────────

    async def tallies(self, *, group_ids: list[str]) -> dict[str, GroupTally]:
        """How many people and entries each of these groups holds; all zeros for one that holds neither."""
        members = await self._members.count_by_group(self._session, group_ids=group_ids)
        entries = await self._entries.count_by_group(self._session, group_ids=group_ids)
        return {
            group_id: GroupTally(member_count=members.get(group_id, 0), entry_count=entries.get(group_id, 0))
            for group_id in group_ids
        }

    async def return_everyone_in(self, *, group_id: str) -> list[str]:
        """Move everybody in this group to the Default one; who moved."""
        return await self._members.return_everyone_in(self._session, org_id=self._org_id, from_group_id=group_id)

    async def copy_contents(
        self, *, from_group_id: str, to_group_id: str, by_user_id: str | None, at: datetime
    ) -> None:
        """Copy one group's entries, extensions, approvers, sealed secrets and spaces settings into another."""
        await self._entries.copy_into(
            self._session, from_group_id=from_group_id, to_group_id=to_group_id, by_user_id=by_user_id, at=at
        )
        await self._extensions.copy_into(
            self._session, from_group_id=from_group_id, to_group_id=to_group_id, by_user_id=by_user_id, at=at
        )
        await self._approvals.copy_into(
            self._session, from_group_id=from_group_id, to_group_id=to_group_id, by_user_id=by_user_id, at=at
        )
        await SecretLevelsDB.copy_sealed(
            self._session, GROUP_SCOPE, from_id=from_group_id, to_id=to_group_id, by_user_id=by_user_id
        )
        await self._copy_spaces(from_group_id=from_group_id, to_group_id=to_group_id)

    async def _copy_spaces(self, *, from_group_id: str, to_group_id: str) -> None:
        """The profiles its people may pick for a further space, and how many spaces they may keep (§12.9)."""
        source = await self._session.get(OrgGroup, from_group_id)
        copy = await self._session.get(OrgGroup, to_group_id)
        if source is None or copy is None:
            return
        copy.max_spaces = source.max_spaces
        await self._session.execute(
            insert(OrgGroupVmProfile).from_select(
                ['group_id', 'vm_profile_id'],
                select(literal(to_group_id), OrgGroupVmProfile.vm_profile_id).where(
                    OrgGroupVmProfile.group_id == from_group_id
                ),
            )
        )

    # ── A person who is gone ────────────────────────────────────────

    async def forget_member(self, *, user_id: str) -> None:
        """Their membership and their place as an approver go; where they placed somebody, their name is cleared."""
        await self._members.forget(self._session, user_id=user_id)
        await self._approvals.forget_approver(self._session, user_id=user_id)

    async def forget_creator(self, *, user_id: str) -> None:
        """Groups they created stay; their name on them is cleared."""
        await self._session.execute(
            update(OrgGroup).where(OrgGroup.created_by_user_id == user_id).values(created_by_user_id=None)
        )

    async def forget_contributor(self, *, user_id: str) -> None:
        """Entries they created, extensions they switched on and approvers they named stay; their name is cleared."""
        await self._entries.forget_creator(self._session, user_id=user_id)
        await self._extensions.forget_enabler(self._session, user_id=user_id)
        await self._approvals.forget_adder(self._session, user_id=user_id)

    async def _first(self, *where: ColumnElement[bool]) -> OrgGroup | None:
        result = await self._session.execute(select(OrgGroup).where(OrgGroup.org_id == self._org_id, *where))
        return result.scalars().first()


class GroupAggregate(TenantScoped):
    """Base for the classes that change an organisation's groups through a `GroupTransaction`.

    Not a singleton: it holds the collaborators it was given, and a
    second construction with different ones must get them.
    """

    def __init__(
        self,
        *,
        sessions: TenantSessions | None = None,
        members: GroupMembersDB | None = None,
        entries: GroupEntriesDB | None = None,
        extensions: GroupExtensionsDB | None = None,
        approvals: GroupApprovalsDB | None = None,
    ) -> None:
        super().__init__(sessions=sessions)
        self._members = members or GroupMembersDB()
        self._entries = entries or GroupEntriesDB()
        self._extensions = extensions or GroupExtensionsDB()
        self._approvals = approvals or GroupApprovalsDB()

    @asynccontextmanager
    async def _transaction(self, org_id: str) -> AsyncIterator[GroupTransaction]:
        """A transaction on the organisation's database: committed on success, rolled back on error."""
        async with self.session_scope(org_id) as session:
            yield GroupTransaction(
                session,
                org_id=org_id,
                members=self._members,
                entries=self._entries,
                extensions=self._extensions,
                approvals=self._approvals,
            )
