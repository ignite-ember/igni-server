"""The attribute names igni server puts on its spans, metrics and log records."""

from __future__ import annotations

from typing import ClassVar


class TelemetryAttribute:
    """One name per attribute, semantic conventions' where one exists, igni's own under ``igni.``."""

    ORG: ClassVar[str] = 'igni.org.id'
    ORG_NAME: ClassVar[str] = 'igni.org.name'
    PRODUCER_KIND: ClassVar[str] = 'igni.producer.kind'
    PRODUCER: ClassVar[str] = 'igni.producer.id'
    APP: ClassVar[str] = 'igni.app.id'
    API: ClassVar[str] = 'igni.api'
    STREAM: ClassVar[str] = 'igni.stream'
    CONNECTION: ClassVar[str] = 'igni.connection.id'
    CONNECTION_NAME: ClassVar[str] = 'igni.connection.name'
    CONNECTION_KIND: ClassVar[str] = 'igni.connection.kind'
    CONNECTION_SCOPE: ClassVar[str] = 'igni.connection.scope'
    MODEL: ClassVar[str] = 'gen_ai.request.model'
    TOKEN_TYPE: ClassVar[str] = 'gen_ai.token.type'
    CACHE_OPERATION: ClassVar[str] = 'igni.cache.operation'
    BUDGET_PERIOD: ClassVar[str] = 'igni.budget.period'
    BUDGET_LIMIT: ClassVar[str] = 'igni.budget.limit'
    DECISIONS_ROUTE: ClassVar[str] = 'igni.decisions.route'
    DECISIONS_ATTEMPTS: ClassVar[str] = 'igni.decisions.attempts'
    LONG_POLL_RECHECKS: ClassVar[str] = 'igni.long_poll.rechecks'
    VM_STATE: ClassVar[str] = 'igni.vm.state'
    NODE: ClassVar[str] = 'igni.node.id'
    NETWORK_DIRECTION: ClassVar[str] = 'network.io.direction'
    DISK_DIRECTION: ClassVar[str] = 'disk.io.direction'
    DISK: ClassVar[str] = 'igni.disk'
    QUEUE_REASON: ClassVar[str] = 'igni.queue.reason'
    INPUT_TOKENS: ClassVar[str] = 'gen_ai.usage.input_tokens'
    OUTPUT_TOKENS: ClassVar[str] = 'gen_ai.usage.output_tokens'
    METHOD: ClassVar[str] = 'http.request.method'
    ROUTE: ClassVar[str] = 'http.route'
    STATUS: ClassVar[str] = 'http.response.status_code'
    ERROR: ClassVar[str] = 'error.type'
