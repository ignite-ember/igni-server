"""Unwrapped data keys, kept in this process's memory for a short time and nowhere else."""

from __future__ import annotations

from collections import OrderedDict
import threading
import time

#: Enough for every secret a busy deployment reads in a few minutes.
MAX_KEYS = 4096


class DataKeyCache:
    """A bounded, time-limited map from a wrapped data key to the key itself."""

    def __init__(self, *, seconds: float, max_keys: int = MAX_KEYS) -> None:
        self._seconds = seconds
        self._max = max_keys
        self._lock = threading.Lock()
        self._keys: OrderedDict[tuple[str, str, bytes], tuple[float, bytes]] = OrderedDict()

    def get(self, provider: str, key_id: str, wrapped: bytes) -> bytes | None:
        """The data key, if it was unwrapped recently enough."""
        if self._seconds <= 0:
            return None
        handle = (provider, key_id, wrapped)
        with self._lock:
            found = self._keys.get(handle)
            if found is None:
                return None
            if found[0] < time.monotonic():
                del self._keys[handle]
                return None
            self._keys.move_to_end(handle)
            return found[1]

    def put(self, provider: str, key_id: str, wrapped: bytes, data_key: bytes) -> None:
        """Keep a data key for the configured time."""
        if self._seconds <= 0:
            return
        with self._lock:
            self._keys[(provider, key_id, wrapped)] = (time.monotonic() + self._seconds, data_key)
            self._keys.move_to_end((provider, key_id, wrapped))
            while len(self._keys) > self._max:
                self._keys.popitem(last=False)

    def clear(self) -> None:
        """Forget every data key."""
        with self._lock:
            self._keys.clear()
