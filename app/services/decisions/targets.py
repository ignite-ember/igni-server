"""Which decisions replicas a route goes to: the guard's pool or the extensions' pool."""

from __future__ import annotations

from typing import Literal

from app.config import settings

DecisionsRoute = Literal['predict', 'decide', 'health']


class DecisionsTargets:
    """The base URLs for one route, from the settings; several when a pool lists replicas."""

    @staticmethod
    def for_route(route: DecisionsRoute) -> list[str]:
        """`decide` goes to the extensions' pool, the rest to the guard's; each defaults to `DECISIONS_URL`."""
        chosen = settings.decisions_extensions_url if route == 'decide' else settings.decisions_guard_url
        listed = chosen if chosen.strip() else settings.decisions_url
        return [url.strip().rstrip('/') for url in listed.split(',') if url.strip()]
