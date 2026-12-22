"""Each audit trail is a hash chain: an edit, an insertion or a removal shows, and retention keeps it verifiable."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import uuid

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from app.db.sql.audit_chain import AuditChain, GENESIS
from app.db.sql.audit_chain_backfill import AuditChainBackfill
from app.db.sql.audit_events import AuditEventDB, AuditRecord
from app.services.portal.audit_chain_check import AuditChainCheck
from tests.audit_rows import insert_audit_event
from tests.conftest import add_member, auth_header, create_org, create_user, make_token, TEST_DB_URL_SYNC

pytestmark = pytest.mark.anyio


def _sql(statement: str, params: dict | None = None, *, untriggered: bool = False) -> list:
    """Run on the shared plane; `untriggered` lifts the append-only trigger, as the owner role could."""
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.begin() as conn:
            if untriggered:
                conn.execute(text('ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update'))
            result = conn.execute(text(statement), params or {})
            rows = result.fetchall() if result.returns_rows else []
            if untriggered:
                conn.execute(text('ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update'))
            return rows
    finally:
        engine.dispose()


async def _three() -> list:
    for route in ('/v1/a', '/v1/b', '/v1/c'):
        await AuditEventDB().record(AuditRecord(method='POST', route=route, status_code=200))
    return _sql('SELECT id, seq, prev_hash, hash FROM audit_events ORDER BY seq')


class TestEachEventLinksToTheOneBefore:
    async def test_events_are_numbered_and_linked_from_genesis(self):
        rows = await _three()

        assert [row.seq for row in rows] == [1, 2, 3]
        assert rows[0].prev_hash == GENESIS
        assert rows[1].prev_hash == rows[0].hash
        assert rows[2].prev_hash == rows[1].hash

    async def test_an_untouched_trail_verifies(self):
        rows = await _three()

        report = await AuditChainCheck().verify(None)

        assert report.intact and report.broken is None
        assert (report.verified, report.first_seq, report.head_seq) == (3, 1, 3)
        assert report.head_hash == rows[-1].hash

    async def test_an_empty_trail_verifies(self):
        report = await AuditChainCheck().verify(None)

        assert report.intact and report.verified == 0 and report.head_seq is None

    async def test_writers_at_once_still_make_one_unbroken_chain(self):
        await asyncio.gather(
            *(AuditEventDB().record(AuditRecord(method='POST', route=f'/v1/{n}', status_code=200)) for n in range(25))
        )

        report = await AuditChainCheck().verify(None)

        assert report.intact and report.verified == 25

    async def test_the_detail_is_hashed_as_it_is_stored(self):
        """Keys that are not strings become strings in JSON; the hash is of what comes back."""
        await AuditEventDB().record(
            AuditRecord(method='POST', route='/v1/x', status_code=200, detail={'n': 1, 'nested': {'b': 2, 'a': [1]}})
        )

        assert (await AuditChainCheck().verify(None)).intact


class TestATamperedTrailShowsWhere:
    async def test_an_edited_event_is_reported_as_altered(self):
        rows = await _three()
        _sql("UPDATE audit_events SET route = '/v1/innocent' WHERE id = :i", {'i': rows[1].id}, untriggered=True)

        report = await AuditChainCheck().verify(None)

        assert not report.intact
        assert report.broken is not None
        assert (report.broken.seq, report.broken.event_id, report.broken.reason) == (2, rows[1].id, 'altered')
        assert report.verified == 1

    async def test_a_removed_event_is_reported_as_missing(self):
        rows = await _three()
        _sql('DELETE FROM audit_events WHERE id = :i', {'i': rows[1].id})

        report = await AuditChainCheck().verify(None)

        assert report.broken is not None
        assert (report.broken.seq, report.broken.reason, report.broken.event_id) == (2, 'missing', None)

    async def test_an_event_rehashed_after_an_edit_breaks_the_next_link(self):
        """Rewriting one event and its own hash is not enough: the event after it still names the old hash."""
        rows = await _three()
        edited = SimpleNamespace(
            **dict(_sql('SELECT * FROM audit_events WHERE id = :i', {'i': rows[1].id})[0]._mapping)
        )
        edited.route = '/v1/innocent'
        _sql(
            'UPDATE audit_events SET route = :r, hash = :h WHERE id = :i',
            {'r': edited.route, 'h': AuditChain.digest(edited, edited.prev_hash), 'i': rows[1].id},
            untriggered=True,
        )

        report = await AuditChainCheck().verify(None)

        assert report.broken is not None
        assert (report.broken.seq, report.broken.reason) == (3, 'relinked')

    async def test_the_first_event_must_start_from_genesis(self):
        rows = await _three()
        _sql("UPDATE audit_events SET prev_hash = :p WHERE id = :i", {'p': 'f' * 64, 'i': rows[0].id}, untriggered=True)

        report = await AuditChainCheck().verify(None)

        assert report.broken is not None
        assert (report.broken.seq, report.broken.reason) == (1, 'relinked')


class TestRetentionKeepsItVerifiable:
    async def test_a_cut_leaves_a_checkpoint_and_the_rest_verifies(self):
        now = datetime.now(timezone.utc)
        engine = create_engine(TEST_DB_URL_SYNC)
        try:
            with engine.begin() as conn:
                for days in (400, 300, 2, 1):
                    insert_audit_event(conn, occurred_at=now - timedelta(days=days), method='POST', route=f'/v1/{days}')
        finally:
            engine.dispose()
        second = _sql('SELECT hash FROM audit_events WHERE seq = 2')[0].hash

        assert await AuditEventDB()._cut(None, now - timedelta(days=30)) == 2

        cut = _sql('SELECT seq, hash, removed FROM audit_checkpoints')
        assert [(row.seq, row.hash, row.removed) for row in cut] == [(2, second, 2)]
        report = await AuditChainCheck().verify(None)
        assert report.intact
        assert (report.checkpoint_seq, report.first_seq, report.verified, report.head_seq) == (2, 3, 2, 4)

    async def test_nothing_older_means_no_cut(self):
        await _three()

        assert await AuditEventDB()._cut(None, datetime.now(timezone.utc) - timedelta(days=30)) == 0
        assert _sql('SELECT count(*) AS n FROM audit_checkpoints')[0].n == 0

    async def test_a_trail_cut_to_nothing_continues_from_the_checkpoint(self):
        rows = await _three()

        assert await AuditEventDB()._cut(None, datetime.now(timezone.utc) + timedelta(seconds=5)) == 3
        await AuditEventDB().record(AuditRecord(method='POST', route='/v1/next', status_code=200))

        after = _sql('SELECT seq, prev_hash FROM audit_events')
        assert [(row.seq, row.prev_hash) for row in after] == [(4, rows[-1].hash)]
        assert (await AuditChainCheck().verify(None)).intact

    async def test_removing_the_checkpoint_is_refused(self):
        await _three()
        await AuditEventDB()._cut(None, datetime.now(timezone.utc) + timedelta(seconds=5))

        with pytest.raises(DBAPIError, match='permanent'):
            _sql('DELETE FROM audit_checkpoints')
        with pytest.raises(DBAPIError, match='permanent'):
            _sql("UPDATE audit_checkpoints SET hash = 'x'")

    async def test_events_removed_without_a_checkpoint_are_reported(self):
        """Deleting the oldest events by hand, rather than through retention, leaves the trail starting mid-chain."""
        rows = await _three()
        _sql('DELETE FROM audit_events WHERE id = :i', {'i': rows[0].id})

        report = await AuditChainCheck().verify(None)

        assert report.broken is not None
        assert (report.broken.seq, report.broken.reason) == (1, 'missing')


class TestTheBackfill:
    def test_existing_events_are_chained_in_the_order_they_happened(self):
        """The migration's backfill, on a copy of the pre-chain table in a scratch schema."""
        schema = f'backfill_{uuid.uuid4().hex[:8]}'
        engine = create_engine(TEST_DB_URL_SYNC)
        now = datetime.now(timezone.utc)
        try:
            with engine.begin() as conn:
                conn.execute(text(f'CREATE SCHEMA {schema}'))
                conn.execute(text(f'SET LOCAL search_path TO {schema}'))
                conn.execute(
                    text(
                        'CREATE TABLE audit_events (id TEXT PRIMARY KEY, occurred_at TIMESTAMPTZ NOT NULL, '
                        'actor_user_id TEXT, actor_email TEXT, org_id TEXT, method TEXT NOT NULL, route TEXT NOT NULL, '
                        'target_type TEXT, target_id TEXT, status_code INTEGER NOT NULL, outcome TEXT NOT NULL, '
                        'client_host TEXT, forwarded_for TEXT, user_agent TEXT, detail JSONB)'
                    )
                )
                conn.execute(
                    text(
                        'CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events '
                        'FOR EACH ROW EXECUTE FUNCTION public.audit_events_are_append_only()'
                    )
                )
                for n, days in enumerate((3, 1, 2)):
                    conn.execute(
                        text(
                            "INSERT INTO audit_events (id, occurred_at, method, route, status_code, outcome, detail) "
                            "VALUES (:i, :t, 'POST', :r, 200, 'success', CAST(:d AS jsonb))"
                        ),
                        {'i': f'e{n}', 't': now - timedelta(days=days), 'r': f'/v1/{days}', 'd': '{"k": 1}'},
                    )

                AuditChainBackfill.upgrade(conn)

                rows = conn.execute(text('SELECT * FROM audit_events ORDER BY seq')).mappings().all()
                assert [row['route'] for row in rows] == ['/v1/3', '/v1/2', '/v1/1']
                prev = GENESIS
                for row in rows:
                    assert row['prev_hash'] == prev
                    assert row['hash'] == AuditChain.digest(SimpleNamespace(**row), prev)
                    prev = row['hash']
                with pytest.raises(DBAPIError, match='append-only'):
                    with conn.begin_nested():
                        conn.execute(text("UPDATE audit_events SET route = 'x'"))
                conn.execute(text(f'DROP SCHEMA {schema} CASCADE'))
        finally:
            engine.dispose()


class TestTheEndpoint:
    @pytest.fixture
    async def admin(self, db):
        user = await create_user(db, email=f'admin-{uuid.uuid4().hex[:6]}@example.com')
        org = await create_org(db, owner_user_id=str(user.user_id), slug=f'o-{uuid.uuid4().hex[:6]}')
        await add_member(db, str(org.id), str(user.user_id), role='admin')
        member = await create_user(db, email=f'member-{uuid.uuid4().hex[:6]}@example.com')
        await add_member(db, str(org.id), str(member.user_id), role='member')
        return {
            'org_id': str(org.id),
            'admin': make_token(str(user.user_id), org_id=str(org.id), org_name='O'),
            'member': make_token(str(member.user_id), org_id=str(org.id), org_name='O'),
        }

    async def test_an_admin_verifies_the_organisations_trail(self, client, admin):
        await client.post('/portal/groups', headers=auth_header(admin['admin']), json={'name': 'g-chain'})

        response = await client.get('/portal/audit-events/verify', headers=auth_header(admin['admin']))

        assert response.status_code == 200, response.text
        body = response.json()
        assert body['intact'] is True and body['verified'] >= 1 and body['head_hash']

    async def test_a_member_is_refused(self, client, admin):
        response = await client.get('/portal/audit-events/verify', headers=auth_header(admin['member']))

        assert response.status_code == 403, response.text

    async def test_the_export_carries_the_chain(self, client, admin):
        await client.post('/portal/groups', headers=auth_header(admin['admin']), json={'name': 'g-export'})

        response = await client.get('/portal/audit-events/export', headers=auth_header(admin['admin']))

        assert response.status_code == 200, response.text
        first = response.text.splitlines()[0]
        assert '"seq":' in first and '"prev_hash":' in first and '"hash":' in first
