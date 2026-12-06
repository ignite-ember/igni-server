"""The ``/metrics`` series, observed over OTLP under their OpenTelemetry names."""

from __future__ import annotations

from collections.abc import Callable, Iterable

from opentelemetry.metrics import CallbackOptions, Meter, Observation
from prometheus_client import CollectorRegistry

from app.monitoring.metrics import REGISTRY, sample_pool
from app.observability.bridged_metrics import BRIDGED_METRICS
from app.observability.schemas import BridgedMetric


class PrometheusBridge:
    """One observable instrument per bridged series, read from the registry at each export."""

    def __init__(self, registry: CollectorRegistry = REGISTRY, metrics: tuple[BridgedMetric, ...] = BRIDGED_METRICS):
        self._registry = registry
        self._metrics = metrics

    def observe(self, meter: Meter) -> None:
        """Register every bridged series on ``meter``."""
        for metric in self._metrics:
            if metric.kind == 'counter':
                meter.create_observable_counter(
                    metric.otel, callbacks=[self._callback(metric)], unit=metric.unit, description=metric.description
                )
            else:
                meter.create_observable_gauge(
                    metric.otel, callbacks=[self._callback(metric)], unit=metric.unit, description=metric.description
                )

    def observations(self, metric: BridgedMetric) -> list[Observation]:
        """The series' current points, its labels renamed and its constant attributes added."""
        if metric.prometheus == 'igni_db_pool_connections_in_use':
            sample_pool()
        family = metric.prometheus.removesuffix('_total')
        sample_name = f'{family}_total' if metric.kind == 'counter' else family
        points = []
        for collected in self._registry.collect():
            if collected.name != family:
                continue
            for sample in collected.samples:
                if sample.name != sample_name:
                    continue
                attributes = {metric.labels.get(k, k): v for k, v in sample.labels.items()} | metric.constant
                points.append(Observation(sample.value, attributes))
        return points

    def _callback(self, metric: BridgedMetric) -> Callable[[CallbackOptions], Iterable[Observation]]:
        def callback(_options: CallbackOptions) -> Iterable[Observation]:
            return self.observations(metric)

        return callback
