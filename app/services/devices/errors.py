"""Why a phone's registration is refused."""

from __future__ import annotations

from app.api.base_v1.schema.devices import DeviceRefusal


class AttestationRefused(Exception):
    """The attestation does not show what igni server needs: says what, for the person and the audit row."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class DeviceRegistrationRefused(Exception):
    """A registration refused, with the stable error the phone reads and the status it is sent with."""

    def __init__(self, refusal: DeviceRefusal, *, status_code: int) -> None:
        super().__init__(refusal.detail)
        self.refusal = refusal
        self.status_code = status_code
