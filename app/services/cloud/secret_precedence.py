"""Which secret of a name counts when several levels have one."""

from __future__ import annotations

from collections.abc import Iterable, Sequence

from app.db.sql.schemas.secret_entry import SecretEntry
from app.db.sql.schemas.secret_scope import SecretScope


class SecretPrecedence:
    """The levels a producer gets secrets from, earliest first: a later level's secret replaces an earlier one's.

    A name locked at a level is that level's: what a later one holds under
    it is ignored. The name is decided before the kind is looked at, so a
    sealed secret that wins hides a normal one: nobody falls back to it.
    """

    def __init__(self, scopes: Sequence[SecretScope], *, locks: set[tuple[SecretScope, str]]) -> None:
        self._scopes = scopes
        self._locks = locks

    def winners(self, entries: Iterable[SecretEntry]) -> dict[str, SecretEntry]:
        """The secret that counts, by name."""
        by_scope: dict[SecretScope, list[SecretEntry]] = {}
        for entry in entries:
            by_scope.setdefault(entry.scope, []).append(entry)
        found: dict[str, SecretEntry] = {}
        locked: set[str] = set()
        for scope in self._scopes:
            for entry in by_scope.get(scope, []):
                if entry.name not in locked:
                    found[entry.name] = entry
            locked |= {name for at, name in self._locks if at == scope}
        return found
