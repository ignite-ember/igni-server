"""An organisation a super admin made an extension available to, while it is available to chosen ones only."""

from sqlalchemy import Column, ForeignKey, Index, Text
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class ExtensionAvailability(Base):
    __tablename__ = 'extension_availability'
    __table_args__ = (Index('idx_extension_availability_org', 'org_id'),)

    client_id: Mapped[str] = Column(
        Text, ForeignKey('registered_clients.client_id', ondelete='CASCADE'), primary_key=True
    )
    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
