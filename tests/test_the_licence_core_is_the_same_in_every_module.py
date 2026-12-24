"""The licence's core is one implementation, copied into each paid module: `SHA256SUMS` is the version they carry.

Each module verifies the licence itself (docs/licence-file.md), so the code
is in each repository. The same list is committed beside every copy, each
repository holds its own files to it, and DocChain's CI compares its list
with the one on this repository's `main`. Nothing here needs a sibling
checkout, so nothing here can be skipped.
"""

from __future__ import annotations

import hashlib
import pathlib

_CORE = pathlib.Path(__file__).resolve().parent.parent / 'app' / 'services' / 'licence'
_LIST = 'SHA256SUMS'
_CHANGED = (
    'The licence core changed. Write the list again (`cd app/services/licence && shasum -a 256 *.py > SHA256SUMS`) '
    'and carry the files and the list to app/licence/ in igni__docchain and igni__code-index; '
    'igni__cloudvm/crates/licence follows the same rules in Rust (docs/licence-file.md).'
)


def test_the_core_is_the_version_its_list_names() -> None:
    files = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in _CORE.glob('*.py')}
    lines = [line.split() for line in (_CORE / _LIST).read_text().splitlines()]

    assert files, f'no licence core at {_CORE}'
    assert {name: digest for digest, name in lines} == files, _CHANGED
