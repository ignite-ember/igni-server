"""Gauges whose values arrive with events, kept until they go stale."""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import datetime, timezone
import threading

from opentelemetry.metrics import CallbackOptions, Observation

from app.observability.schemas import AttributeValue, GaugePoint


class GaugeStore:
    """The last value of each gauge per attribute set; a stale one is no longer observed."""

    def __init__(self, clock: Callable[[], datetime] | None = None) -> None:
        self._clock = clock or (lambda: datetime.now(timezone.utc))
        self._lock = threading.Lock()
        self._points: dict[str, dict[tuple[tuple[str, AttributeValue], ...], GaugePoint]] = {}

    def put(self, name: str, point: GaugePoint) -> None:
        with self._lock:
            self._points.setdefault(name, {})[tuple(sorted(point.attributes.items()))] = point

    def put_by(self, name: str, key: str, point: GaugePoint) -> None:
        """``point`` in place of every point of ``name`` sharing its ``key`` attribute: a rename, not a new series."""
        with self._lock:
            held = self._points.setdefault(name, {})
            for stale in [k for k, p in held.items() if p.attributes.get(key) == point.attributes.get(key)]:
                del held[stale]
            held[tuple(sorted(point.attributes.items()))] = point

    def replace(self, name: str, points: list[GaugePoint]) -> None:
        """Every point of ``name`` at once: one that is not here is gone."""
        with self._lock:
            self._points[name] = {tuple(sorted(p.attributes.items())): p for p in points}

    def fresh(self, name: str) -> list[GaugePoint]:
        now = self._clock()
        with self._lock:
            held = self._points.get(name, {})
            for key in [key for key, point in held.items() if point.expires_at <= now]:
                del held[key]
            return list(held.values())

    def callback(self, name: str) -> Callable[[CallbackOptions], Iterable[Observation]]:
        def observe(_options: CallbackOptions) -> Iterable[Observation]:
            return [Observation(point.value, point.attributes) for point in self.fresh(name)]

        return observe

    def clear(self) -> None:
        with self._lock:
            self._points.clear()
