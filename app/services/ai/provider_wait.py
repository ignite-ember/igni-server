"""How long a provider asked its caller to wait, from its `Retry-After` header or its message."""

from __future__ import annotations

from collections.abc import Mapping
import re

#: "Please wait 60 seconds before retrying", "retry after 20 seconds", "try again in 1.5s".
_IN_MESSAGE = re.compile(
    r'(?:wait|retry after|try again in)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)?\b',
    re.IGNORECASE,
)


class ProviderWait:
    """Reads a provider's asked-for wait out of its error answer."""

    @staticmethod
    def asked(headers: Mapping[str, str], message: str) -> float | None:
        """The seconds asked for, the header first; `None` when the answer names none."""
        lowered = {name.lower(): value for name, value in headers.items()}
        for name, scale in (('retry-after-ms', 0.001), ('retry-after', 1.0)):
            raw = lowered.get(name)
            if raw is None:
                continue
            try:
                return max(float(raw) * scale, 0.0)
            except ValueError:
                continue
        found = _IN_MESSAGE.search(message)
        if found is None:
            return None
        seconds = float(found.group(1))
        return seconds / 1000 if (found.group(2) or 's').lower().startswith('m') else seconds
