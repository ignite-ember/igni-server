"""A VM credential as the VM holds it, and the successor each exchange draws for it.

    igvm1.<org_id>.<family_id>.<generation>.<secret>

For audience `igni-vm`; igni server stores only the secret's hash
(`app.services.cloud.vm_credentials`).
"""

from __future__ import annotations

import hashlib
import secrets

from pydantic import BaseModel

from app.db.sql.models.vm_credential import IGNI_VM
from app.services.identity.errors import OAuthError

_PREFIX = 'igvm1'


class VmCredentialString(BaseModel):
    """The parts of a VM credential."""

    org_id: str
    family_id: str
    generation: int
    secret: str

    def render(self) -> str:
        return f'{_PREFIX}.{self.org_id}.{self.family_id}.{self.generation}.{self.secret}'

    @property
    def secret_hash(self) -> str:
        return hashlib.sha256(self.secret.encode()).hexdigest()

    @classmethod
    def parse(cls, value: str) -> VmCredentialString:
        parts = value.split('.')
        if len(parts) != 5 or parts[0] != _PREFIX or not parts[3].isdigit():
            raise OAuthError.invalid_grant(f'not a VM credential for {IGNI_VM}')
        return cls(org_id=parts[1], family_id=parts[2], generation=int(parts[3]), secret=parts[4])

    @classmethod
    def fresh(cls, org_id: str, family_id: str) -> VmCredentialString:
        """A new family's first credential."""
        return cls(org_id=org_id, family_id=family_id, generation=0, secret=secrets.token_urlsafe(32))

    def successor(self) -> VmCredentialString:
        """The credential of the next generation, its secret drawn at random."""
        return self.model_copy(update={'generation': self.generation + 1, 'secret': secrets.token_urlsafe(32)})
