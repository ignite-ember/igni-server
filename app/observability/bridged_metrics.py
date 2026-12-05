"""Every ``/metrics`` series, and the name it has over OTLP."""

from __future__ import annotations

from app.observability.schemas import BridgedMetric

#: Read from the Prometheus registry at each OTLP export, so both carry the same numbers.
BRIDGED_METRICS: tuple[BridgedMetric, ...] = (
    BridgedMetric(
        prometheus='igni_audit_write_failures_total',
        otel='igni.audit.write_failures',
        kind='counter',
        unit='{event}',
        description='Audit events that could not be written: privileged actions with no record.',
    ),
    BridgedMetric(
        prometheus='igni_audit_events_written_total',
        otel='igni.audit.events_written',
        kind='counter',
        unit='{event}',
        description='Audit events written.',
    ),
    BridgedMetric(
        prometheus='igni_retention_failures_total',
        otel='igni.retention.failures',
        kind='counter',
        unit='{round}',
        description='Retention rounds that raised.',
    ),
    BridgedMetric(
        prometheus='igni_retention_last_success_timestamp_seconds',
        otel='igni.retention.last_success',
        kind='gauge',
        unit='s',
        description='Unix time of the last completed retention round; 0 means never.',
    ),
    BridgedMetric(
        prometheus='igni_dependency_up',
        otel='igni.dependency.up',
        kind='gauge',
        unit='1',
        description='1 when the dependency answered its last readiness check.',
        labels={'dependency': 'igni.dependency.name'},
    ),
    BridgedMetric(
        prometheus='igni_clock_skew_seconds',
        otel='igni.clock.skew',
        kind='gauge',
        unit='s',
        description="This process's clock minus the database's.",
    ),
    BridgedMetric(
        prometheus='igni_db_pool_timeouts_total',
        otel='db.client.connection.timeouts',
        kind='counter',
        unit='{timeout}',
        description='Requests that failed because no database connection came free in time.',
        constant={'db.client.connection.pool.name': 'igni'},
    ),
    BridgedMetric(
        prometheus='igni_db_pool_connections_in_use',
        otel='db.client.connection.count',
        kind='gauge',
        unit='{connection}',
        description="Database connections checked out of this process's pool.",
        constant={'db.client.connection.pool.name': 'igni', 'db.client.connection.state': 'used'},
    ),
    BridgedMetric(
        prometheus='igni_db_pool_capacity',
        otel='db.client.connection.max',
        kind='gauge',
        unit='{connection}',
        description='Concurrent queries this process can run.',
        constant={'db.client.connection.pool.name': 'igni'},
    ),
    BridgedMetric(
        prometheus='igni_server_errors_total',
        otel='igni.http.server.errors',
        kind='counter',
        unit='{response}',
        description='Responses with a 5xx status, by route template.',
        labels={'route': 'http.route'},
    ),
    BridgedMetric(
        prometheus='igni_email_codes_throttled_total',
        otel='igni.email.codes_throttled',
        kind='counter',
        unit='{code}',
        description='Verification codes not sent because a limit was reached.',
        labels={'purpose': 'igni.email.purpose', 'reason': 'igni.email.reason'},
    ),
    BridgedMetric(
        prometheus='igni_chat_queue_depth',
        otel='igni.chat.queue.depth',
        kind='gauge',
        unit='{request}',
        description='Model requests waiting for a free slot, by organisation.',
        labels={'org': 'igni.org.id'},
    ),
    BridgedMetric(
        prometheus='igni_chat_leases_total',
        otel='igni.chat.leases',
        kind='counter',
        unit='{request}',
        description="Model requests given a slot, by the connection's scope.",
        labels={'scope': 'igni.connection.scope'},
    ),
    BridgedMetric(
        prometheus='igni_build_info',
        otel='igni.build.info',
        kind='gauge',
        unit='1',
        description='Always 1; the version attribute is the payload.',
        labels={'version': 'service.version'},
    ),
)

#: Series whose OTLP counterpart is recorded directly, with more attributes than the Prometheus labels allow.
RECORDED_INSTEAD: dict[str, str] = {
    'igni_http_requests_total': 'http.server.request.duration',
    'igni_http_request_duration_seconds': 'http.server.request.duration',
    'igni_chat_queue_wait_seconds': 'igni.chat.queue.wait',
}
