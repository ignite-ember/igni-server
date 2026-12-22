"""Verifying one audit trail's hash chain, from its start or last checkpoint to its head."""

from __future__ import annotations

from app.api.base_v1.schema.portal.audit import AuditChainBreak, AuditChainReport
from app.db.sql.audit_chain import AuditChain, GENESIS
from app.db.sql.audit_events import AuditEventDB
from app.db.sql.models.audit_event import AuditColumns

#: Events read per round trip.
PAGE = 2000


class AuditChainCheck:
    """Walks a trail in `seq` order and reports the first event that does not verify."""

    def __init__(self, *, db: AuditEventDB | None = None) -> None:
        self._db = db or AuditEventDB()

    async def verify(self, org_id: str | None) -> AuditChainReport:
        cut = await self._db.last_cut(org_id=org_id)
        expected_seq = int(cut.seq) + 1 if cut is not None else 1
        prev_hash = str(cut.hash) if cut is not None else GENESIS
        report = AuditChainReport(
            intact=True,
            verified=0,
            first_seq=expected_seq,
            checkpoint_seq=int(cut.seq) if cut is not None else None,
        )
        after = expected_seq - 1
        while True:
            rows = await self._db.chain_page(org_id=org_id, after_seq=after, limit=PAGE)
            if not rows:
                return report
            for row in rows:
                reason = self._fault(row, expected_seq, prev_hash)
                if reason is not None:
                    report.intact = False
                    report.broken = AuditChainBreak(
                        seq=expected_seq, event_id=str(row.id) if reason != 'missing' else None, reason=reason
                    )
                    return report
                report.verified += 1
                report.head_seq = int(row.seq)
                report.head_hash = str(row.hash)
                prev_hash = str(row.hash)
                expected_seq += 1
            after = int(rows[-1].seq)

    @staticmethod
    def _fault(row: AuditColumns, expected_seq: int, prev_hash: str) -> str | None:
        """Why `row` does not continue the chain, or None when it does."""
        if row.seq != expected_seq:
            return 'missing'
        if row.prev_hash != prev_hash:
            return 'relinked'
        if AuditChain.digest(row, prev_hash) != row.hash:
            return 'altered'
        return None
