"""A person's scheduled runs wait for them to sign in: tell them once, and stop telling once they have.

A VM whose credential was revoked (sign-out, an admin, 90 days unused)
holds its due scheduled runs instead of failing them. The node agent
reports that here; igni server tells the person — an active member of
the organisation, in a group that may use the cloud — with one
notification per revoked family, whose target is the cloud sign-in. A
person removed from the organisation is no member, and is told nothing.
Their next sign-in of the VM marks the notification read.
"""

from __future__ import annotations

from fastapi import HTTPException, status

from app.api.base_v1.schema.sign_in_wanted import SignInWantedBody
from app.api.base_v1.schema.sign_in_wanted_answer import SignInWantedAnswer
from app.db.sql.cloud_standing import CloudStandingDB
from app.db.sql.models.org_group import LOCAL
from app.db.sql.models.producer_feed import GROUP_LOCAL_ONLY
from app.db.sql.notifications import NotificationsDB
from app.db.sql.producer_feed import ProducerFeedDB
from app.db.sql.schemas.notification import NotificationDraft, NotificationTarget
from app.db.sql.vm_credentials import VmCredentialsDB
from app.services.auth.jwt_service import PERSON
from app.services.cloud.vm_sign_in_occasions import VmSignInOccasion
from app.services.identity.errors import OAuthError
from app.services.notifications.nudge import Nudger

#: igni's own notifications come from igni, not from an extension.
SOURCE = 'igni'
#: The notification's kind, and the page its button opens: the cloud sign-in.
KIND = 'cloud_sign_in'


class ScheduledSignIns:
    """Tells a person their scheduled runs wait for a sign-in, and withdraws it when they sign in."""

    def __init__(
        self,
        *,
        members: ProducerFeedDB | None = None,
        standing: CloudStandingDB | None = None,
        credentials: VmCredentialsDB | None = None,
        notifications: NotificationsDB | None = None,
        nudger: Nudger | None = None,
    ) -> None:
        self._members = members or ProducerFeedDB()
        self._standing = standing or CloudStandingDB()
        self._credentials = credentials or VmCredentialsDB()
        self._notifications = notifications or NotificationsDB()
        self._nudger = nudger or Nudger()

    async def wanted(
        self, org_id: str, user_id: str, body: SignInWantedBody, *, by_client_id: str
    ) -> SignInWantedAnswer:
        """Tell the person, unless they are no active member of this life, local-only, or signed in."""
        member = (await self._members.members_in(org_id, [user_id])).get(user_id)
        if member is None or not member.active or member.incarnation != body.incarnation:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail='No active member of this organisation holds that VM',
            )
        if (await self._standing.standing(org_id, [user_id]))[user_id].mode == LOCAL:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"{GROUP_LOCAL_ONLY}: this person's group runs igni only on their computers",
            )
        latest = await self._credentials.latest(org_id, PERSON, user_id)
        if latest is not None and latest.revoked_at is None:
            return SignInWantedAnswer(notified=False)
        written = await self._notifications.tell(
            org_id=org_id,
            user_ids=[user_id],
            draft=self._draft(body, by_client_id=by_client_id, org_id=org_id, family=latest.id if latest else None),
        )
        if written:
            created = written[0].created_at
            await self._nudger.wake({user_id}, cursor=created.isoformat() if created else '')
        return SignInWantedAnswer(notified=bool(written))

    async def check(self, org_id: str, user_id: str) -> None:
        """Whether the gateway may bind the person's VM for a scheduled task now: 404 or 409 when not."""
        member = (await self._members.members_in(org_id, [user_id])).get(user_id)
        if member is None or not member.active:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail='No active member of this organisation holds that VM',
            )
        latest = await self._credentials.latest(org_id, PERSON, user_id)
        try:
            VmSignInOccasion.SCHEDULED_TASK.allow_after(latest.revoked_reason if latest is not None else None)
        except OAuthError as refusal:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=refusal.description) from refusal

    async def withdraw(self, org_id: str, user_id: str) -> int:
        """The person signed the VM in: what told them it waited is read now."""
        return await self._notifications.withdraw(org_id=org_id, user_id=user_id, source=SOURCE, kind=KIND)

    @staticmethod
    def _draft(body: SignInWantedBody, *, by_client_id: str, org_id: str, family: str | None) -> NotificationDraft:
        if body.waiting == 1:
            line = 'One scheduled task in your cloud igni runs once you sign in again.'
        elif body.waiting > 1:
            line = f'{body.waiting} scheduled tasks in your cloud igni run once you sign in again.'
        else:
            line = 'Your scheduled tasks in your cloud igni run once you sign in again.'
        return NotificationDraft(
            source=SOURCE,
            source_client_id=by_client_id,
            kind=KIND,
            title='Your scheduled tasks are waiting for you to sign in',
            body=line,
            target=NotificationTarget(page=KIND, params={'org_id': org_id}),
            event_key=f'{KIND}:{family or body.incarnation}',
        )
