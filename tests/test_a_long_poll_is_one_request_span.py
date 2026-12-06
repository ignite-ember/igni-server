"""A long poll exports one request span, not one SQL span per recheck.

The Fleet gateway's `GET /v1/platform/producers?wait=25` rechecks the
database every second while nothing changes. Each recheck's statements
were exported as spans, about 190 per poll, so an idle deployment's Tempo
grew by megabytes an hour. Only the first read is traced now; the request's
span says how many rechecks there were, and the rechecks keep the
request's trace for their log lines.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from opentelemetry import trace as otel_trace
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
import pytest
from sqlalchemy import create_engine, text

from app.config import OtelConfig
from app.observability.attributes import TelemetryAttribute as A
from app.observability.otel import ServerTelemetry
from app.services.cloud import long_poll
from app.services.cloud.long_poll import LongPoll

RECHECKS = 20


class _Signal:
    async def wait(self, timeout: float) -> None:
        return None


class _NoNotifications:
    @asynccontextmanager
    async def listening(self) -> AsyncIterator[_Signal]:
        yield _Signal()


@pytest.fixture
def telemetry():
    telemetry = ServerTelemetry()
    yield telemetry
    telemetry.stop()


@pytest.fixture(autouse=True)
def _quiet_plane(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(long_poll, 'FeedSignals', _NoNotifications)


def _polling_app(telemetry: ServerTelemetry, exported: InMemorySpanExporter, *, found_on: int | None):
    """One long-poll route whose read is two SQL statements, empty until read number *found_on*."""
    app = FastAPI()
    config = OtelConfig(
        exporter_otlp_endpoint='http://otel-collector:4318', metrics_exporter='none', logs_exporter='none'
    )
    assert telemetry.start(app, config, span_exporter=exported).ok
    engine = create_engine('sqlite://')
    telemetry.watch_engine(engine)
    reads: list[int] = []
    traces: list[int] = []

    async def fetch() -> list[int]:
        reads.append(len(reads) + 1)
        traces.append(otel_trace.get_current_span().get_span_context().trace_id)
        with engine.connect() as conn:
            conn.execute(text('SELECT 1'))
            conn.execute(text('SELECT 2'))
        return [len(reads)] if found_on is not None and len(reads) >= found_on else []

    @app.get('/v1/platform/producers')
    async def producers(wait: float = 0) -> list[int]:
        return await LongPoll.run(fetch, wait=wait)

    return app, reads, traces


def _statements(exported: InMemorySpanExporter) -> list:
    return [s for s in exported.get_finished_spans() if s.kind is otel_trace.SpanKind.CLIENT]


def _request(exported: InMemorySpanExporter):
    (server,) = [s for s in exported.get_finished_spans() if s.kind is otel_trace.SpanKind.SERVER]
    return server


class TestALongPoll:
    def test_an_idle_poll_exports_the_first_read_and_one_request_span(self, telemetry, monkeypatch):
        exported = InMemorySpanExporter()
        app, reads, traces = _polling_app(telemetry, exported, found_on=None)
        deadline = iter(float(i) for i in range(10_000))
        monkeypatch.setattr(long_poll, 'time', SimpleNamespace(monotonic=lambda: next(deadline)))

        response = TestClient(app).get('/v1/platform/producers', params={'wait': RECHECKS})
        telemetry.flush()

        assert response.status_code == 200 and response.json() == []
        assert len(reads) == RECHECKS + 1
        # The first read's two statements; none of the rechecks'.
        assert len(_statements(exported)) == 2
        server = _request(exported)
        assert server.attributes[A.LONG_POLL_RECHECKS] == RECHECKS
        assert len(exported.get_finished_spans()) <= 3
        # The rechecks still run in the request's trace, so their log lines carry it.
        assert set(traces) == {server.context.trace_id}

    def test_a_poll_that_finds_a_change_on_a_recheck_answers_it(self, telemetry):
        exported = InMemorySpanExporter()
        app, reads, _ = _polling_app(telemetry, exported, found_on=4)

        response = TestClient(app).get('/v1/platform/producers', params={'wait': 25})
        telemetry.flush()

        assert response.json() == [4]
        assert len(_statements(exported)) == 2
        assert _request(exported).attributes[A.LONG_POLL_RECHECKS] == 3

    def test_a_read_that_finds_something_at_once_is_traced_as_before(self, telemetry):
        exported = InMemorySpanExporter()
        app, reads, _ = _polling_app(telemetry, exported, found_on=1)

        response = TestClient(app).get('/v1/platform/producers', params={'wait': 25})
        telemetry.flush()

        assert response.json() == [1]
        assert len(_statements(exported)) == 2
        assert A.LONG_POLL_RECHECKS not in (_request(exported).attributes or {})

    def test_after_a_long_poll_statements_are_traced_again(self, telemetry):
        exported = InMemorySpanExporter()
        app, _, _ = _polling_app(telemetry, exported, found_on=3)
        client = TestClient(app)
        client.get('/v1/platform/producers', params={'wait': 25})
        telemetry.flush()
        exported.clear()

        client.get('/v1/platform/producers', params={'wait': 0})
        telemetry.flush()

        assert len(_statements(exported)) == 2
