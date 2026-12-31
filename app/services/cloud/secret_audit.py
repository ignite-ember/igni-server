"""What a request that sets, removes or reads named secrets says in its audit row: scopes and names, never a value."""

from __future__ import annotations

from starlette.requests import Request

from app.api.base_v1.schema.audit_detail import (
    SealedOnlyAudit,
    SecretLockAudit,
    SecretRemovedAudit,
    SecretSetAudit,
    SecretsReadAudit,
)
from app.api.base_v1.schema.named_secrets import NamedSecretRecord, VmSecretSet
from app.db.sql.schemas.secret_scope import SecretScope
from app.middlewares.request_audit import RequestAudit
from app.security.producer import ProducerCaller

#: What the audit row names as the target, per scope.
_TARGET_TYPES = {
    'organisation': 'organization',
    'group': 'group',
    'app': 'app',
    'profile': 'vm_profile',
    'space': 'space',
    'person': 'user',
}
#: What the audit row names as the target of a read, per producer kind.
_PRODUCER_TARGET_TYPES = {'app': 'app', 'space': 'space', 'person': 'user'}


class SecretAudit:
    @staticmethod
    def set(request: Request, scope: SecretScope, record: NamedSecretRecord, *, created: bool) -> None:
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_TARGET_TYPES[scope.scope], target_id=scope.scope_id)
        audit.add_detail(
            SecretSetAudit(
                scope=scope.scope,
                scope_id=scope.scope_id,
                name=record.name,
                created=created,
                sealed=record.sealed,
                services=record.services,
                addresses=[str(address) for address in record.addresses],
            )
        )

    @staticmethod
    def locked(request: Request, scope: SecretScope, name: str, *, locked: bool) -> None:
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_TARGET_TYPES[scope.scope], target_id=scope.scope_id)
        audit.add_detail(SecretLockAudit(scope=scope.scope, scope_id=scope.scope_id, name=name, locked=locked))

    @staticmethod
    def sealed_only(request: Request, scope: SecretScope, *, sealed_only: bool) -> None:
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_TARGET_TYPES[scope.scope], target_id=scope.scope_id)
        audit.add_detail(SealedOnlyAudit(scope=scope.scope, scope_id=scope.scope_id, sealed_only=sealed_only))

    @staticmethod
    def removed(request: Request, scope: SecretScope, name: str) -> None:
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_TARGET_TYPES[scope.scope], target_id=scope.scope_id)
        audit.add_detail(SecretRemovedAudit(scope=scope.scope, scope_id=scope.scope_id, name=name))

    @staticmethod
    def read(request: Request, caller: ProducerCaller, secrets: VmSecretSet) -> None:
        """A VM's read of its merged secrets: who read them, and the names it got."""
        audit = RequestAudit.of(request)
        audit.set_target(target_type=_PRODUCER_TARGET_TYPES[caller.kind], target_id=caller.id)
        names = [secret.name for secret in secrets.secrets]
        audit.add_detail(SecretsReadAudit(producer=caller.kind, producer_id=caller.id, names=names))
