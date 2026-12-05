"""The OTLP exporters for one collector, over HTTP or gRPC."""

from __future__ import annotations

from opentelemetry.exporter.otlp.proto.grpc._log_exporter import OTLPLogExporter as GrpcLogExporter
from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import OTLPMetricExporter as GrpcMetricExporter
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter as GrpcSpanExporter
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter as HttpLogExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter as HttpMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter as HttpSpanExporter
from opentelemetry.sdk._logs.export import LogRecordExporter
from opentelemetry.sdk.metrics.export import MetricExporter
from opentelemetry.sdk.trace.export import SpanExporter

from app.config import OtelConfig


class OtlpExporters:
    """Each signal's exporter; for ``http/protobuf`` the signal's path is appended to the base URL."""

    def __init__(self, config: OtelConfig) -> None:
        self._base = config.endpoint.rstrip('/')
        self._grpc = config.exporter_otlp_protocol == 'grpc'
        self._headers = config.headers()
        self._insecure = self._base.lower().startswith('http://')

    def spans(self) -> SpanExporter:
        if self._grpc:
            return GrpcSpanExporter(endpoint=self._base, headers=self._headers, insecure=self._insecure)
        return HttpSpanExporter(endpoint=f'{self._base}/v1/traces', headers=self._headers)

    def metrics(self) -> MetricExporter:
        if self._grpc:
            return GrpcMetricExporter(endpoint=self._base, headers=self._headers, insecure=self._insecure)
        return HttpMetricExporter(endpoint=f'{self._base}/v1/metrics', headers=self._headers)

    def logs(self) -> LogRecordExporter:
        if self._grpc:
            return GrpcLogExporter(endpoint=self._base, headers=self._headers, insecure=self._insecure)
        return HttpLogExporter(endpoint=f'{self._base}/v1/logs', headers=self._headers)
