"""One call to a model connection, as a span and a point on ``igni.upstream.request.duration``."""

from __future__ import annotations

import time
from types import TracebackType
from typing import Literal

from opentelemetry.trace import Span, Status, StatusCode, Tracer

from app.observability.attributes import TelemetryAttribute as A
from app.observability.meters import IgniMeters
from app.observability.otel import ProcessTelemetry
from app.observability.schemas import UpstreamReading
from app.services.ai.backend import BackendLease


class UpstreamCall:
    """Measures one attempt until the connection answers with a status, or fails.

    The span is not made current, so a stream's lines are read outside it;
    it ends with the answer's status.
    """

    def __init__(
        self, api: Literal['chat', 'messages'], lease: BackendLease, *, model: str, tracer: Tracer | None = None
    ) -> None:
        self._tracer = tracer or ProcessTelemetry().tracer(__name__)
        self._reading = UpstreamReading(
            api=api,
            connection_id=lease.backend_id,
            connection_kind=lease.kind.value,
            connection_scope=lease.scope.value,
            connection_name=lease.name,
            model=model,
            duration_s=0.0,
        )
        self._started = 0.0
        self._span: Span | None = None

    def __enter__(self) -> UpstreamCall:
        self._started = time.perf_counter()
        self._span = self._tracer.start_span(
            f'igni.upstream {self._reading.connection_kind}',
            attributes={
                A.API: self._reading.api,
                A.CONNECTION: self._reading.connection_id,
                A.CONNECTION_KIND: self._reading.connection_kind,
                A.CONNECTION_SCOPE: self._reading.connection_scope,
                A.MODEL: self._reading.model,
            },
        )
        return self

    def answered(self, status: int) -> None:
        """The connection answered ``status``; a status outside 2xx is the error type, as HTTP's conventions say."""
        error = None if 200 <= status < 300 else str(status)
        self._finish(self._reading.model_copy(update={'status': status, 'error_type': error}))

    def __exit__(
        self, kind: type[BaseException] | None, error: BaseException | None, _tb: TracebackType | None
    ) -> None:
        if self._span is None:
            return
        update = {'error_type': kind.__name__} if kind is not None else {}
        self._finish(self._reading.model_copy(update=update))

    def _finish(self, reading: UpstreamReading) -> None:
        span, self._span = self._span, None
        if span is None:
            return
        reading = reading.model_copy(update={'duration_s': time.perf_counter() - self._started})
        if reading.status is not None:
            span.set_attribute(A.STATUS, reading.status)
        if reading.error_type is not None:
            span.set_attribute(A.ERROR, reading.error_type)
            span.set_status(Status(StatusCode.ERROR))
        span.end()
        IgniMeters().upstream_answered(reading)
