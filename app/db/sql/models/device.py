"""Device and DeviceKey models — a phone a person registered from igni mobile, and its two signing keys.

A device is never deleted: revoking it sets `revoked_at`, so a decision
signed with one of its keys can still be traced to the phone after the
person removed it. Only an active device's keys verify (docs/devices.md).
"""

from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    ForeignKeyConstraint,
    Index,
    PrimaryKeyConstraint,
    Text,
    text,
    TIMESTAMP,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped

from app.db.sql.models import TenantBase


class Device(TenantBase):
    __tablename__ = 'devices'
    __table_args__ = (
        PrimaryKeyConstraint('id', name='pk_devices'),
        # A person's active phones, which is every read but the audit's.
        Index('ix_devices_user_active', 'user_id', postgresql_where=text('revoked_at IS NULL')),
    )

    id: Mapped[str] = Column(Text, nullable=False)
    user_id: Mapped[str] = Column(Text, nullable=False)
    #: `ios` or `android`.
    platform: Mapped[str] = Column(Text, nullable=False)
    #: What the phone calls itself ("Dana's iPhone"), for the person's list.
    name: Mapped[str] = Column(Text, nullable=False)
    #: `apple-app-attest`, `android-key` or `none`.
    attestation: Mapped[str] = Column(Text, nullable=False)
    #: False only where the deployment lets phones that cannot attest register.
    attested: Mapped[bool] = Column(Boolean, nullable=False)
    #: Where the keys live as attested: `strongbox`, `tee`, `app-attest`, or
    #: `unattested`.
    security_level: Mapped[str] = Column(Text, nullable=False)
    #: App Attest's key id and its public key (SPKI, base64url), kept for
    #: assertions at the token exchange (SRV-3).
    app_attest_key_id: Mapped[str | None] = Column(Text, nullable=True)
    app_attest_public_key: Mapped[str | None] = Column(Text, nullable=True)
    created_at: Mapped[datetime] = Column(
        TIMESTAMP(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    revoked_at: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)
    #: Who revoked it: the person, or an administrator.
    revoked_by: Mapped[str | None] = Column(Text, nullable=True)
    #: Where igni's push relay reaches the phone (SRV-7, "the device's relay
    #: token"): `apns` or `fcm`, the token the push service issued, and for
    #: APNs which of Apple's environments issued it. The phone sends it each
    #: time igni runs, and it is kept only while the deployment sends pushes.
    #: Cleared when the relay says the token is gone, and when the phone is
    #: revoked. The token is stored sealed (`encrypt_secret_async`), as the
    #: other credentials at rest are; `DevicesDB` seals and opens it.
    push_provider: Mapped[str | None] = Column(Text, nullable=True)
    push_token: Mapped[str | None] = Column(Text, nullable=True, info={'encrypted': True})
    push_environment: Mapped[str | None] = Column(Text, nullable=True)
    push_token_at: Mapped[datetime | None] = Column(TIMESTAMP(timezone=True), nullable=True)


class DeviceKey(TenantBase):
    __tablename__ = 'device_keys'
    __table_args__ = (
        PrimaryKeyConstraint('device_id', 'role', name='pk_device_keys'),
        ForeignKeyConstraint(['device_id'], ['devices.id'], name='fk_device_keys_device', ondelete='CASCADE'),
        UniqueConstraint('kid', name='uq_device_keys_kid'),
    )

    device_id: Mapped[str] = Column(Text, nullable=False)
    #: `quick` (signs without a prompt) or `strong` (asks for Face ID or a
    #: fingerprint each time).
    role: Mapped[str] = Column(Text, nullable=False)
    #: The key's RFC 7638 thumbprint: the `kid` a signed decision names.
    kid: Mapped[str] = Column(Text, nullable=False)
    #: The P-256 point, base64url, as in the JWK.
    x: Mapped[str] = Column(Text, nullable=False)
    y: Mapped[str] = Column(Text, nullable=False)
