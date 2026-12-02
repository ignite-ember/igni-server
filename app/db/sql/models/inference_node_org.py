"""An organisation a super admin chose for a shared model connection, while it is available to chosen ones only."""

from sqlalchemy import Column, ForeignKey, Index, Text
from sqlalchemy.orm import Mapped

from app.db.sql.models import Base


class InferenceNodeOrg(Base):
    __tablename__ = 'inference_node_orgs'
    __table_args__ = (Index('idx_inference_node_orgs_org', 'org_id'),)

    node_id: Mapped[str] = Column(Text, ForeignKey('inference_nodes.node_id', ondelete='CASCADE'), primary_key=True)
    org_id: Mapped[str] = Column(Text, ForeignKey('organizations.id', ondelete='CASCADE'), primary_key=True)
