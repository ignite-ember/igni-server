"""What else is known of a node, folded into what its probe said: a stale heartbeat, a queue, a full gauge."""

from __future__ import annotations

from app.services.ai.schemas import HealthState, NodeHealth, NodeMetrics

# A registered node whose heartbeats stopped this long ago is degraded
# even if it still answers a probe — something is wrong with whatever was
# supposed to be checking in for it.
_HEARTBEAT_GRACE_SECONDS = 180


def combine(
    probe: NodeHealth,
    *,
    in_flight: int,
    max_concurrent: int,
    last_seen_seconds_ago: float | None,
    metrics: NodeMetrics | None = None,
) -> NodeHealth:
    """Fold what we know from elsewhere into the probe result.

    A node can answer a probe and still not be well: it may be saturated,
    or it may be a registered node that has stopped heartbeating while its
    endpoint stays up — which means whatever was supposed to be renewing
    the registration has died, and the node is minutes from dropping out
    of rotation with nothing having said so.

    Only ever downgrades. A probe that failed is not rescued by the node
    looking idle.
    """
    if probe.state is not HealthState.HEALTHY:
        return probe

    if last_seen_seconds_ago is not None and last_seen_seconds_ago > _HEARTBEAT_GRACE_SECONDS:
        return probe.model_copy(
            update={
                'state': HealthState.DEGRADED,
                'detail': f'Answering, but has not checked in for {int(last_seen_seconds_ago)}s',
            }
        )

    # A queue inside the node is the strongest signal available, and the
    # one our own gauge cannot produce. ``max_concurrent`` exists
    # precisely to stop work piling up somewhere we can neither see nor
    # balance; if it is piling up anyway, the limit is set too high for
    # this hardware — or somebody else is using the GPU.
    if metrics is not None and metrics.waiting:
        return probe.model_copy(
            update={
                'state': HealthState.DEGRADED,
                'detail': f'{metrics.waiting} request(s) queued on the node itself',
            }
        )

    if max_concurrent and in_flight >= max_concurrent:
        return probe.model_copy(update={'state': HealthState.DEGRADED, 'detail': 'At its concurrency limit'})

    return probe
