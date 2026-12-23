"""The key service the settings name, built once per process."""

from __future__ import annotations

import threading

from app.config import settings
from app.services.secrets.kms.enums import KmsProvider
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.key_service import KeyService

_lock = threading.Lock()
_built: dict[str, KeyService] = {}


def configured_provider() -> KmsProvider | None:
    """The key service the settings name, or ``None`` when stored secrets stay under Fernet."""
    name = (settings.secret_kms_provider or '').strip().lower()
    if not name:
        return None
    try:
        return KmsProvider(name)
    except ValueError as exc:
        names = ', '.join(p.value for p in KmsProvider)
        raise KmsUnavailable(f'SECRET_KMS_PROVIDER={name!r} is not one of {names}') from exc


def _build(provider: KmsProvider) -> KeyService:
    timeout = settings.secret_kms_timeout_seconds
    if provider is KmsProvider.TRANSIT:
        from app.services.secrets.kms.transit import TransitKeyService

        return TransitKeyService(
            addr=settings.secret_kms_transit_addr,
            key=settings.secret_kms_transit_key,
            mount=settings.secret_kms_transit_mount,
            namespace=settings.secret_kms_transit_namespace,
            token_file=settings.secret_kms_transit_token_file,
            ca_file=settings.secret_kms_transit_ca_file,
            timeout=timeout,
        )
    if provider is KmsProvider.AWS_KMS:
        from app.services.secrets.kms.aws_kms import AwsKmsKeyService

        return AwsKmsKeyService(
            key_id=settings.secret_kms_aws_key_id,
            region=settings.secret_kms_aws_region,
            endpoint=settings.secret_kms_aws_endpoint,
            timeout=timeout,
        )
    if provider is KmsProvider.GCP_KMS:
        from app.services.secrets.kms.gcp_kms import GcpKmsKeyService

        return GcpKmsKeyService(
            key=settings.secret_kms_gcp_key,
            credentials_file=settings.secret_kms_gcp_credentials_file,
            endpoint=settings.secret_kms_gcp_endpoint,
            timeout=timeout,
        )
    from app.services.secrets.kms.azure_key_vault import AzureKeyVaultKeyService

    return AzureKeyVaultKeyService(
        key_url=settings.secret_kms_azure_key_url, client_id=settings.secret_kms_azure_client_id, timeout=timeout
    )


def key_service() -> KeyService | None:
    """The configured key service, or ``None`` when none is configured."""
    provider = configured_provider()
    if provider is None:
        return None
    with _lock:
        if provider.value not in _built:
            try:
                _built[provider.value] = _build(provider)
            except KmsUnavailable:
                raise
            except Exception as exc:  # noqa: BLE001 — each SDK raises its own tree; the type is the reason
                raise KmsUnavailable(f'{provider.value} could not be set up ({type(exc).__name__})') from exc
        return _built[provider.value]


def use(service: KeyService | None) -> None:
    """Replace the built key service; tests and the readiness probe's fakes only."""
    with _lock:
        _built.clear()
        if service is not None:
            _built[service.provider.value] = service
