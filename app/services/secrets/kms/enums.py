"""The key services a deployment can wrap its stored secrets with."""

from __future__ import annotations

from enum import StrEnum


class KmsProvider(StrEnum):
    """A key service, named as Fleet's node agent names it."""

    TRANSIT = 'transit'
    AWS_KMS = 'aws_kms'
    GCP_KMS = 'gcp_kms'
    AZURE_KEY_VAULT = 'azure_key_vault'
