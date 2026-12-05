"""What the telemetry records: one reading per event, and how a Prometheus series is renamed for OTLP."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

#: A metric attribute's value.
AttributeValue = str | int | bool


class BridgedMetric(BaseModel):
    """One ``/metrics`` series, as it is exported over OTLP."""

    model_config = ConfigDict(frozen=True)

    prometheus: str
    otel: str
    kind: Literal['counter', 'gauge']
    unit: str
    description: str
    #: Prometheus label → OTLP attribute.
    labels: dict[str, str] = Field(default_factory=dict)
    #: Attributes every point carries.
    constant: dict[str, str] = Field(default_factory=dict)


class ModelCallReading(BaseModel):
    """One model request that ended with tokens to count."""

    api: Literal['chat', 'messages']
    org_id: str | None
    producer_kind: str
    producer_id: str
    app_id: str | None = None
    model: str
    connection_id: str
    connection_kind: str
    connection_scope: str
    #: What the portal calls the connection; reported beside its id on ``igni.connection.info``, never on this.
    connection_name: str | None = None
    stream: bool
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    duration_s: float


class UpstreamReading(BaseModel):
    """One call to a model connection: how long until it answered, and how."""

    api: Literal['chat', 'messages']
    connection_id: str
    connection_kind: str
    connection_scope: str
    connection_name: str | None = None
    model: str
    status: int | None = None
    #: The status for an answer that is not 2xx, else the exception's class; None when it went well.
    error_type: str | None = None
    duration_s: float


class BudgetReading(BaseModel):
    """An organisation's use of one budget, as a request was checked against it."""

    org_id: str
    model: str
    period: str
    limit: Literal['tokens', 'requests']
    used: int
    maximum: int
    expires_at: datetime


class DecisionRelayReading(BaseModel):
    """One call relayed to the decisions service."""

    org_id: str | None
    producer_kind: str
    route: Literal['predict', 'decide']
    status: int
    attempts: int
    duration_s: float


class GaugePoint(BaseModel):
    """A gauge's last value for one set of attributes, until it goes stale."""

    attributes: dict[str, AttributeValue]
    value: float
    expires_at: datetime
