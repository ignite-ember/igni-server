"""An admin creating an account with a temporary password, or issuing a member a new one."""

from __future__ import annotations

import logging

from fastapi import HTTPException, status

from app.api.base_v1.schema.portal.team import CreatedAccountResponse, PasswordResetResponse
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.models.user_role import Role
from app.db.sql.org_domains import OrgDomainDB
from app.db.sql.team import TeamDB
from app.db.sql.user import UserDB
from app.security.account_domains import email_domain
from app.services.auth.passwords import Passwords
from app.services.auth.temporary_passwords import TemporaryPasswords
from app.services.identity.account_refusals import AccountRefusals
from app.services.portal.session_withdrawal import SessionWithdrawal

logger = logging.getLogger(__name__)

#: The only accounts whose password igni keeps; the others sign in through their provider.
_PASSWORD_PROVIDER = 'email'


class AdminAccounts:
    """Accounts an admin vouches for: each holds a temporary password until its person chooses one."""

    def __init__(
        self,
        *,
        users: UserDB | None = None,
        team: TeamDB | None = None,
        domains: OrgDomainDB | None = None,
        passwords: Passwords | None = None,
        temporary: TemporaryPasswords | None = None,
        sessions: SessionWithdrawal | None = None,
    ) -> None:
        self._users = users or UserDB()
        self._team = team or TeamDB()
        self._domains = domains or OrgDomainDB()
        self._passwords = passwords or Passwords()
        self._temporary = temporary or TemporaryPasswords()
        self._sessions = sessions or SessionWithdrawal()

    async def create(
        self, *, email: str, full_name: str | None, role: str, current_user: PortalUser
    ) -> CreatedAccountResponse:
        """Make an account in the admin's organisation; a pending invitation for the address becomes it."""
        address = email.strip().lower()
        self._require_role(role)
        await self._require_own_domain(address, org_id=current_user.org_id)
        if await self._users.by_address(address) is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f'{address} already has an account. Reset their password from their row instead.',
            )
        pending = await self._team.get_member_by_email(current_user.org_id, address)
        converted = pending is not None and pending.status == 'invited'

        temporary = self._temporary.issue()
        with AccountRefusals():
            user = await self._users.create(
                address,
                hashed_password=self._passwords.hash(temporary),
                full_name=(full_name or '').strip() or None,
                must_change_password=True,
                role=role,
            )
        user_id = str(user.user_id)
        member = await self._team.get_member(current_user.org_id, user_id)
        if member is None:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail='The account was made but did not join this organisation.',
            )
        logger.info('Account %s created in org %s by %s', user_id, current_user.org_id, current_user.user_id)
        return CreatedAccountResponse(
            id=user_id,
            user_id=user_id,
            email=address,
            full_name=user.full_name,
            role=str(member.role),
            status=str(member.status),
            joined_at=member.created_at,
            assigned_by=current_user.user_id,
            must_change_password=True,
            temporary_password=temporary,
            invitation_converted=converted,
        )

    async def reset_password(self, *, user_id: str, current_user: PortalUser) -> PasswordResetResponse:
        """Give a member of the admin's organisation a new temporary password and end every session they hold."""
        if user_id == current_user.user_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail='Cannot reset your own password here; change it instead',
            )
        member = await self._team.get_member(current_user.org_id, user_id)
        account = await self._users.get_by_user_id(user_id) if member is not None else None
        if account is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='Member not found')
        if account.auth_provider != _PASSWORD_PROVIDER:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f'{account.email} signs in with {account.auth_provider}, so igni keeps no password for them.',
            )

        temporary = self._temporary.issue()
        with AccountRefusals():
            await self._users.set_temporary_password(user_id, self._passwords.hash(temporary))
        watermark = await self._sessions.withdraw(user_id)
        logger.info('Password reset for %s in org %s by %s', user_id, current_user.org_id, current_user.user_id)
        return PasswordResetResponse(user_id=user_id, temporary_password=temporary, tokens_valid_after=watermark)

    @staticmethod
    def _require_role(role: str) -> None:
        valid_roles = {r.value for r in Role}
        if role not in valid_roles:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f'Invalid role. Must be one of: {", ".join(sorted(valid_roles))}',
            )

    async def _require_own_domain(self, address: str, *, org_id: str) -> None:
        domains = await self._domains.domains_of(org_id)
        if email_domain(address) not in domains:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=(
                    f"{address} is not on one of this organisation's domains ({', '.join(domains) or 'none yet'}). "
                    'A super admin can add a domain.'
                ),
            )
