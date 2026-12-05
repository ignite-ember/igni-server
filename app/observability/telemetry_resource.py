"""The resource every span, metric and log record of this process carries."""

from __future__ import annotations

import os
import socket
from typing import ClassVar

from opentelemetry.sdk.resources import OTELResourceDetector, Resource


class TelemetryResource:
    """``service.*`` and the deployment environment; ``OTEL_RESOURCE_ATTRIBUTES`` overrides any of them."""

    ENVIRONMENT: ClassVar[str] = 'deployment.environment.name'
    #: The name before semantic conventions 1.27, still what many dashboards filter on.
    LEGACY_ENVIRONMENT: ClassVar[str] = 'deployment.environment'

    @classmethod
    def build(cls, *, service_name: str, version: str, environment: str) -> Resource:
        given = OTELResourceDetector().detect().attributes
        environment = str(given.get(cls.ENVIRONMENT) or given.get(cls.LEGACY_ENVIRONMENT) or environment)
        defaults = Resource.create(
            {
                'service.name': service_name,
                'service.namespace': 'igni',
                'service.version': version,
                'service.instance.id': os.environ.get('HOSTNAME') or socket.gethostname(),
            }
        )
        return defaults.merge(Resource(dict(given))).merge(
            Resource({cls.ENVIRONMENT: environment, cls.LEGACY_ENVIRONMENT: environment})
        )
