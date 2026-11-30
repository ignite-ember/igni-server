"""igni's offline licence: the file, its signature, the band and the lapse sequence.

Specification: igni server's `docs/licence-file.md`. The modules in this
package are copied byte for byte into each paid module; keep them free
of imports from outside the package.
"""

from .band import band_verdict, BandState, BandVerdict, module_band, ModuleBand
from .clock import CLOCK_AGREEMENT, CLOCK_TOLERANCE, ClockStore, HighWaterMark, LicenceClock
from .dates import Dates
from .format import (
    Bands,
    DEFAULT_GRACE_DAYS,
    Entitlement,
    LicenceEnvelope,
    LicenceKind,
    LicencePayload,
    MAX_GRACE_DAYS,
    Module,
)
from .keys import RELEASE_KEYS, TrustedKeys
from .signer import LicenceSigner
from .source import Clock, DEFAULT_LICENCE_PATH, LicenceFile, SystemClock
from .status import GRACE, LicenceReading, LicenceState, LicenceStatus, ModuleStatus, Operation, Reason
from .verifier import (
    Base64Url,
    LicenceError,
    LicenceMalformed,
    LicenceSignatureInvalid,
    LicenceUnknownKey,
    LicenceVerifier,
)

__all__ = [
    'BandState',
    'BandVerdict',
    'Bands',
    'Base64Url',
    'Clock',
    'CLOCK_AGREEMENT',
    'CLOCK_TOLERANCE',
    'ClockStore',
    'DEFAULT_GRACE_DAYS',
    'DEFAULT_LICENCE_PATH',
    'Dates',
    'Entitlement',
    'GRACE',
    'HighWaterMark',
    'LicenceClock',
    'LicenceEnvelope',
    'LicenceError',
    'LicenceFile',
    'LicenceKind',
    'LicenceMalformed',
    'LicencePayload',
    'LicenceReading',
    'LicenceSignatureInvalid',
    'LicenceSigner',
    'LicenceState',
    'LicenceStatus',
    'LicenceUnknownKey',
    'LicenceVerifier',
    'MAX_GRACE_DAYS',
    'Module',
    'ModuleBand',
    'ModuleStatus',
    'Operation',
    'RELEASE_KEYS',
    'Reason',
    'SystemClock',
    'TrustedKeys',
    'band_verdict',
    'module_band',
]
