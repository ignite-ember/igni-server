"""Who a request was for, written onto the span it runs in."""

from __future__ import annotations

from opentelemetry import trace

from app.observability.attributes import TelemetryAttribute as A
from app.observability.meters import IgniMeters
from app.observability.schemas import AttributeValue, DecisionRelayReading, ModelCallReading


class SpanTags:
    """Organisation, producer, model and connection on the current span; ids only, never an address."""

    @staticmethod
    def model_call(reading: ModelCallReading) -> None:
        attributes = IgniMeters.model_attributes(reading) | {
            A.PRODUCER: reading.producer_id,
            A.INPUT_TOKENS: reading.input_tokens,
            A.OUTPUT_TOKENS: reading.output_tokens,
        }
        SpanTags._tag(attributes)

    @staticmethod
    def decision(reading: DecisionRelayReading, *, producer_id: str) -> None:
        attributes: dict[str, AttributeValue] = {
            A.DECISIONS_ROUTE: reading.route,
            A.DECISIONS_ATTEMPTS: reading.attempts,
            A.PRODUCER_KIND: reading.producer_kind,
            A.PRODUCER: producer_id,
        }
        if reading.org_id:
            attributes[A.ORG] = reading.org_id
        SpanTags._tag(attributes)

    @staticmethod
    def _tag(attributes: dict[str, AttributeValue]) -> None:
        span = trace.get_current_span()
        if span.is_recording():
            span.set_attributes(attributes)
