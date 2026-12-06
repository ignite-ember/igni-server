"""OpenTelemetry traces, metrics and logs, to the customer's own collector and nowhere else.

Off unless ``OTEL_EXPORTER_OTLP_ENDPOINT`` names a collector
(:class:`~app.config.OtelConfig`); there is no default endpoint, and with
none :meth:`ServerTelemetry.start` builds nothing — no provider, no
instrumentation, no exporter. With one, each signal is on unless its
``OTEL_*_EXPORTER`` is ``none``:

* **Traces** — FastAPI (a span per request, continuing an incoming
  ``traceparent``), httpx (a span per outgoing request, carrying
  ``traceparent`` on to the inference nodes, the modules and the decisions
  service) and SQLAlchemy (a span per parameterised statement, on every
  engine the database layer reports through :meth:`ProcessTelemetry.watch_engine`).
* **Metrics** — every ``/metrics`` series under its OpenTelemetry name
  (:class:`~app.observability.prometheus_bridge.PrometheusBridge`), and the
  ones recorded with more attributes than ``/metrics`` allows
  (:class:`~app.observability.meters.IgniMeters`).
* **Logs** — every record the root logger handles, its message redacted
  (:class:`~app.observability.otlp_log_handler.OtlpLogHandler`), with the
  trace and span it was written in.

**Not exported:** request and response bodies, request headers, the query
string and full URL (an OAuth callback's ``code`` is in one), and the
caller's address and user agent. :class:`SpanScrubber` drops those span
attributes on the way out; a log message loses its credentials and keeps
only a URL's host.

The providers are not installed as OpenTelemetry's process-wide defaults:
they are handed to the instrumentations, so stopping leaves the process as
it was.
"""

from __future__ import annotations

from collections.abc import Sequence
import logging
from typing import ClassVar
from urllib.parse import urlsplit

from fastapi import FastAPI
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.sqlalchemy.engine import EngineTracer
from opentelemetry.metrics import NoOpMeterProvider
from opentelemetry.sdk._logs import LoggerProvider
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor, LogRecordExporter
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import MetricReader, PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import NoOpTracer, Tracer
from opentelemetry.util.types import AttributeValue
from pydantic import BaseModel
from sqlalchemy.engine import Engine
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import OtelConfig, settings
from app.observability.meters import IgniMeters
from app.observability.otlp_exporters import OtlpExporters
from app.observability.otlp_log_handler import OtlpLogHandler
from app.observability.prometheus_bridge import PrometheusBridge
from app.observability.telemetry_resource import TelemetryResource
from app.utils.singleton import SingletonMeta

logger = logging.getLogger(__name__)


class SpanScrubber:
    """The span attributes igni server never exports."""

    DROP: ClassVar[frozenset[str]] = frozenset(
        {
            # The full URL and query string: a callback's ``code``, a link's token.
            'http.url',
            'url.full',
            'url.query',
            'http.target',
            # Who called: their address and their browser.
            'client.address',
            'client.port',
            'http.client_ip',
            'net.peer.ip',
            'net.sock.peer.addr',
            'network.peer.address',
            'network.peer.port',
            'user_agent.original',
            'http.user_agent',
        }
    )
    #: Header capture is off unless an ``OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_*``
    #: variable turns it on; whatever such a variable asks for is dropped here.
    DROP_PREFIXES: ClassVar[tuple[str, ...]] = ('http.request.header.', 'http.response.header.')

    @classmethod
    def keeps(cls, key: str) -> bool:
        return key not in cls.DROP and not key.startswith(cls.DROP_PREFIXES)

    @classmethod
    def attributes(cls, span: ReadableSpan) -> dict[str, AttributeValue]:
        """What is exported: the kept attributes, plus the host the dropped URL named.

        The httpx instrumentation records its target only as ``http.url``,
        which is dropped for its query string — and with it the one thing
        that says which inference node or module was called. The host and
        port are not secrets (no path, no query, no credentials), so they go
        out as ``server.address`` / ``server.port`` when the span has none.
        """
        source = dict(span.attributes or {})
        kept: dict[str, AttributeValue] = {k: v for k, v in source.items() if cls.keeps(k)}
        url = source.get('url.full') or source.get('http.url')
        if isinstance(url, str) and 'server.address' not in kept:
            try:
                parts = urlsplit(url)
                host, port = parts.hostname, parts.port
            except ValueError:
                host, port = None, None
            if host:
                kept['server.address'] = host
                if port is not None and 'server.port' not in kept:
                    kept['server.port'] = port
        return kept

    @classmethod
    def scrub(cls, span: ReadableSpan) -> ReadableSpan:
        return ReadableSpan(
            name=span.name,
            context=span.context,
            parent=span.parent,
            resource=span.resource,
            attributes=cls.attributes(span),
            events=span.events,
            links=span.links,
            kind=span.kind,
            status=span.status,
            start_time=span.start_time,
            end_time=span.end_time,
            instrumentation_scope=span.instrumentation_scope,
        )


class ScrubbingExporter(SpanExporter):
    """Hands the wrapped exporter :class:`SpanScrubber`'s copies."""

    def __init__(self, inner: SpanExporter) -> None:
        self._inner = inner

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        return self._inner.export([SpanScrubber.scrub(span) for span in spans])

    def shutdown(self) -> None:
        self._inner.shutdown()

    def force_flush(self, timeout_millis: int = 30000) -> bool:
        return self._inner.force_flush(timeout_millis)


class TelemetryStart(BaseModel):
    """What :meth:`ServerTelemetry.start` did: started, or why not."""

    ok: bool
    #: Empty for the ordinary case of no endpoint, which needs no warning.
    reason: str = ''


class ServerTelemetry:
    """The providers for each signal and what feeds them, or none.

    Plain instance state, so a test builds its own and stops it. The
    process's one is :class:`ProcessTelemetry`.
    """

    #: Paths not traced: scrapes and probes, many times a minute.
    EXCLUDED_URLS: ClassVar[str] = '/metrics$,/health$,/ready$,/version$'

    def __init__(self) -> None:
        self._tracer_provider: TracerProvider | None = None
        self._meter_provider: MeterProvider | None = None
        self._logger_provider: LoggerProvider | None = None
        self._log_handler: OtlpLogHandler | None = None
        self._app: FastAPI | None = None

    @property
    def tracing(self) -> bool:
        """Whether :meth:`start` built a tracer provider that has not been stopped."""
        return self._tracer_provider is not None

    @property
    def metering(self) -> bool:
        return self._meter_provider is not None

    @property
    def shipping_logs(self) -> bool:
        return self._logger_provider is not None

    def start(
        self,
        app: FastAPI,
        config: OtelConfig,
        *,
        span_exporter: SpanExporter | None = None,
        metric_reader: MetricReader | None = None,
        log_exporter: LogRecordExporter | None = None,
    ) -> TelemetryStart:
        """Export ``app``'s traces, metrics and logs to ``config``'s collector, if one is named.

        ``span_exporter``, ``metric_reader`` and ``log_exporter`` replace the OTLP ones, for tests.
        """
        if not config.enabled:
            return TelemetryStart(ok=False)
        parts = urlsplit(config.endpoint)
        if parts.scheme.lower() not in ('http', 'https') or not parts.hostname:
            reason = (
                f'OTEL_EXPORTER_OTLP_ENDPOINT {config.endpoint!r} is not an http:// or https:// URL; '
                'nothing is exported.'
            )
            logger.warning(reason)
            return TelemetryStart(ok=False, reason=reason)
        self.stop()
        resource = TelemetryResource.build(
            service_name=config.service_name, version=settings.app_version, environment=settings.app_env
        )
        exporters = OtlpExporters(config)
        signals = []
        if config.traces_exporter == 'otlp':
            self._trace(app, resource, span_exporter or exporters.spans())
            signals.append('traces')
        if config.metrics_exporter == 'otlp':
            reader = metric_reader or PeriodicExportingMetricReader(
                exporters.metrics(), export_interval_millis=config.metric_export_interval
            )
            self._meter(resource, reader)
            signals.append('metrics')
        if config.logs_exporter == 'otlp':
            self._log(resource, log_exporter or exporters.logs())
            signals.append('logs')
        logger.info(
            'Exporting OpenTelemetry %s to %s (%s).',
            ', '.join(signals) or 'nothing',
            config.endpoint,
            config.exporter_otlp_protocol,
        )
        return TelemetryStart(ok=True)

    def _trace(self, app: FastAPI, resource: Resource, exporter: SpanExporter) -> None:
        provider = TracerProvider(resource=resource)
        provider.add_span_processor(BatchSpanProcessor(ScrubbingExporter(exporter)))
        FastAPIInstrumentor.instrument_app(
            app,
            tracer_provider=provider,
            meter_provider=NoOpMeterProvider(),
            excluded_urls=self.EXCLUDED_URLS,
            exclude_spans=['receive', 'send'],
        )
        HTTPXClientInstrumentor().instrument(tracer_provider=provider, meter_provider=NoOpMeterProvider())
        self._tracer_provider, self._app = provider, app

    def _meter(self, resource: Resource, reader: MetricReader) -> None:
        provider = MeterProvider(resource=resource, metric_readers=[reader])
        meter = provider.get_meter('igni-server')
        PrometheusBridge().observe(meter)
        IgniMeters().bind(meter)
        self._meter_provider = provider

    def _log(self, resource: Resource, exporter: LogRecordExporter) -> None:
        provider = LoggerProvider(resource=resource)
        provider.add_log_record_processor(BatchLogRecordProcessor(exporter))
        handler = OtlpLogHandler(provider)
        logging.getLogger().addHandler(handler)
        self._logger_provider, self._log_handler = provider, handler

    def tracer(self, name: str) -> Tracer:
        """A tracer on this process's provider; one that records nothing while traces are off."""
        if self._tracer_provider is None:
            return NoOpTracer()
        return self._tracer_provider.get_tracer(name)

    def watch_engine(self, engine: AsyncEngine | Engine) -> None:
        """Trace ``engine``'s statements. The database layer calls this for every engine it makes."""
        if self._tracer_provider is None:
            return
        sync_engine = engine.sync_engine if isinstance(engine, AsyncEngine) else engine
        meter = NoOpMeterProvider().get_meter(__name__)
        EngineTracer(
            self._tracer_provider.get_tracer('app.db'),
            sync_engine,
            meter.create_up_down_counter('db.client.connections.usage'),
        )

    def flush(self) -> None:
        for provider in (self._tracer_provider, self._meter_provider, self._logger_provider):
            if provider is not None:
                provider.force_flush()

    def stop(self) -> None:
        """Export what is held and stop instrumenting. Safe when not started."""
        tracer_provider, meter_provider, logger_provider = (
            self._tracer_provider,
            self._meter_provider,
            self._logger_provider,
        )
        handler, app = self._log_handler, self._app
        self._tracer_provider, self._meter_provider, self._logger_provider = None, None, None
        self._log_handler, self._app = None, None
        if tracer_provider is not None:
            if app is not None:
                FastAPIInstrumentor.uninstrument_app(app)
            HTTPXClientInstrumentor().uninstrument()
            EngineTracer.remove_all_event_listeners()
            tracer_provider.shutdown()
        if meter_provider is not None:
            IgniMeters().unbind()
            meter_provider.shutdown()
        if handler is not None:
            logging.getLogger().removeHandler(handler)
        if logger_provider is not None:
            logger_provider.shutdown()


class ProcessTelemetry(ServerTelemetry, metaclass=SingletonMeta):
    """The process's one :class:`ServerTelemetry`.

    A singleton, like the ``*DB`` classes and for the same reason: what it
    instruments is process-wide (httpx's transports, the engines' event
    listeners and the root logger), and the database layer reports engines
    from wherever it makes them, with no request or app in hand to carry an
    instance.
    """
