"""What a request that sets or removes a named secret says in its audit row: the scope and the name, never the value."""

from __future__ import annotations

from starlette.requests import Request

from app.api.base_v1.schema.audit_detail import SecretRemovedAudit, SecretSetAudit
from app.db.sql.schemas.secret_scope import SecretScope
from app.middlewares.request_audit import RequestAudit

#: What the audit row names as the target, per scope.
_TARGET_TYPES = {'group': 'group', 'app': 'app', 'profile': 'vm_profile', 'space': 'space', 'person': 'user'}


class SecretAudit:
    @staticmethod
    def set(request: Request, scope: SecretScope, name: str, *, created: bool) -> None:
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_TARGET_TYPES[scope.scope], target_id=scope.scope_id)
        audit.add_detail(SecretSetAudit(scope=scope.scope, scope_id=scope.scope_id, name=name, created=created))

    @staticmethod
    def removed(request: Request, scope: SecretScope, name: str) -> None:
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_TARGET_TYPES[scope.scope], target_id=scope.scope_id)
        audit.add_detail(SecretRemovedAudit(scope=scope.scope, scope_id=scope.scope_id, name=name))
