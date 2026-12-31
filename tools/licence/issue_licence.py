#!/usr/bin/env python
"""Issue igni licence files. Ignite Ember's tool; customers have no use for it.

    # a licence, signed by the release key in Cloud KMS as whoever gcloud
    # is logged in as: one --module per paid module, NAME[=USERS][@EXPIRES]
    KEY=projects/ignite-ember-signing/locations/europe-west4/keyRings/igni-release
    CLOUDSDK_ACTIVE_CONFIG_NAME=ignite-ember \\
    IGNI_LICENCE_KMS_KEY=$KEY/cryptoKeys/licence-ie-2026/cryptoKeyVersions/1 \\
    python tools/licence/issue_licence.py issue --key-id ie-2026 \\
        --licence-id IE-2026-0042 --customer "Example Bank N.V." \\
        --expires 2027-10-29 --module codeindex=100 --module docchain=50 \\
        --module factory --module autopilot=50 --out example-bank.licence.json

    # what a file says, and whether this release accepts it:
    python tools/licence/issue_licence.py inspect example-bank.licence.json

The release key lives in Cloud KMS and never leaves it: `--kms-key`, or
`IGNI_LICENCE_KMS_KEY`, names its version, and `gcloud` signs with it as
the account it is logged in as. Only that account may. Before the file is
written it is verified against `RELEASE_KEYS`, so a key id and a key that
do not match never reach a customer. Every signature is in the key
project's audit log. igni__business-ops `ops/key-ceremony.md`.

A key file is for tests and for a key made with `keygen`: `--key-file`,
or the file named by `IGNI_LICENCE_KEY_FILE`, or the PEM in
`IGNI_LICENCE_KEY`. `keygen` never writes into a git working tree.

Rules the tool keeps so a customer never receives a licence that will
not work: bands are 50, 100, 200, 500, 1,000 and then thousands (an
evaluation is at most 25 people); the Factory has no band; Autopilot
needs the Factory in the same licence.

**Two formats.** Without `--format` the tool writes format 1, whose band
is named `users` and is never enforced. `--format 2` writes the format
whose band is named `people` and binds: over it everything keeps working
for a grace month, and then new commitments are refused. In format 2 the
band is written `--module codeindex=people:100`; `people:null` is no cap
(the unlimited tier); Fleet alone may name `app_vms:20` (how many apps
may exist at a time; spaces never count) and `grace:60` (the grace month in
days). A release that does not understand format 2 treats the modules in
it as unlicensed, so issue format 2 only after every module that reads
it has been upgraded.

**Renewing without a module.** A module that is not renewed stays in the
licence with its old expiry, so it goes on to read-only rather than off:
`--module docchain=50@2026-10-29`. Dropping it would switch it off.
"""

from __future__ import annotations

import argparse
from datetime import date, datetime, time, timezone
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

# Run as `python tools/licence/issue_licence.py` from the repository root.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from pydantic import ValidationError

from app.services.licence import (
    Base64Url,
    Entitlement,
    LicenceError,
    LicenceKind,
    LicencePayload,
    LicenceReading,
    LicenceSigner,
    LicenceStatus,
    LicenceVerifier,
    MAX_GRACE_DAYS,
    Module,
    RELEASE_KEYS,
    TrustedKeys,
)

#: The test key's id. Its public half is the checkout's `tests/fixtures/licence/dev-keys.json`: the
#: shipped package does not name it (app/services/licence/keys.py).
TEST_KEY_ID = 'igni-test-1'


class IssueRefused(Exception):
    """The licence asked for would not work for the customer, or the key cannot be used."""


def load_test_keys() -> dict[str, str]:
    """The test key, from the source checkout this runs in."""
    path = TrustedKeys.dev_keys_file()
    if path is None:
        raise IssueRefused('the test key is in a source checkout only (tests/fixtures/licence/dev-keys.json)')
    keys: dict[str, str] = json.loads(path.read_text(encoding='utf-8'))
    return keys


class ModuleSpec:
    """One `--module` from the command line.

    Format 1: `NAME[=USERS][@YYYY-MM-DD]` — the band is a number and it is written as `users`.

    Format 2: `NAME[=people:N[,app_vms:N][,grace:N]][@YYYY-MM-DD]` — the band is
    written as `people`, `null` is no cap, `app_vms` is Fleet's cap on
    apps at a time and `grace` is the grace month in days.
    """

    @staticmethod
    def parse(
        text: str,
        *,
        default_expires: date | None,
        fmt: int = 1,
    ) -> tuple[Module, Entitlement]:
        rest, _, expires_text = text.partition('@')
        name, _, band_text = rest.partition('=')
        try:
            module = Module(name.strip().lower())
        except ValueError as exc:
            raise IssueRefused(f'{name!r} is not a module: {", ".join(m.value for m in Module)}') from exc
        expires_day = date.fromisoformat(expires_text) if expires_text else default_expires
        if expires_day is None:
            raise IssueRefused(f'{module.value} has no expiry: pass --expires or {module.value}@YYYY-MM-DD')
        expires = Dates.midnight(expires_day)
        if fmt == 1:
            users = int(band_text) if band_text else None
            return module, Entitlement(users=users, expires=expires)
        return module, ModuleSpec._format_two(module, band_text, expires)

    @staticmethod
    def _format_two(module: Module, band_text: str, expires: datetime) -> Entitlement:
        """Format 2's `people:`, `app_vms:` and `grace:` fields."""
        if not band_text:
            # The factory takes no band; a banded module without one is refused by the payload's rules.
            return Entitlement(expires=expires)
        fields: dict[str, int | None] = {}
        for part in band_text.split(','):
            key, sep, value = part.partition(':')
            key = key.strip()
            if not sep:
                raise IssueRefused(
                    f'format 2 names the band people: write --module {module.value}=people:{key.strip()}'
                )
            if key not in ('people', 'app_vms', 'grace'):
                raise IssueRefused(f'{key!r} is not a field of a format-2 licence: people, app_vms or grace')
            if key in fields:
                raise IssueRefused(f'{module.value} names {key} twice')
            if key == 'grace':
                if value.strip() == 'null':
                    raise IssueRefused(f'{module.value} grace is a number of days, or nothing at all')
                days = ModuleSpec._number(module, key, value)
                if not 0 <= days <= MAX_GRACE_DAYS:
                    raise IssueRefused(f'a grace month is 0 to {MAX_GRACE_DAYS} days, not {days}')
                fields[key] = days
            elif value.strip() == 'null':
                fields[key] = None
            else:
                fields[key] = ModuleSpec._number(module, key, value)
        if 'app_vms' in fields and module is not Module.FLEET:
            raise IssueRefused(f"app_vms is Fleet's alone; {module.value} does not name it")
        if 'grace' in fields and module is not Module.FLEET:
            raise IssueRefused(f"grace is Fleet's alone; {module.value} does not name it")
        if module is Module.FACTORY and fields:
            raise IssueRefused('the Factory is flat: it takes no band')
        # Only the fields the licence names are written: absent and null are different things.
        named: dict[str, object] = {'expires': expires}
        if 'people' in fields:
            named['people'] = fields['people']
        if 'app_vms' in fields:
            named['app_vms'] = fields['app_vms']
        if 'grace' in fields:
            named['grace_days'] = fields['grace']
        return Entitlement(**named)  # type: ignore[arg-type]

    @staticmethod
    def _number(module: Module, key: str, value: str) -> int:
        try:
            return int(value)
        except ValueError as exc:
            raise IssueRefused(f'{module.value} {key} is not a number: {value!r}') from exc


class Dates:
    @staticmethod
    def midnight(day: date) -> datetime:
        """A licence lapses at 00:00 UTC on its expiry date."""
        return datetime.combine(day, time(0, 0), tzinfo=timezone.utc)


class KmsSigningKey(Ed25519PrivateKey):
    """The release key in Cloud KMS, signing through `gcloud`.

    Only `sign` and `public_key` mean anything: the private half cannot be
    read out of KMS, so there are no bytes to give. An Ed25519PrivateKey
    so that LicenceSigner, which is the same in every module, takes it."""

    _VERSION = re.compile(
        r'projects/([^/]+)/locations/([^/]+)/keyRings/([^/]+)/cryptoKeys/([^/]+)/cryptoKeyVersions/(\d+)'
    )

    def __init__(self, version: str) -> None:
        match = self._VERSION.fullmatch(version)
        if match is None:
            raise IssueRefused(f'{version!r} is not a KMS key version (projects/…/cryptoKeyVersions/N)')
        if shutil.which('gcloud') is None:
            raise IssueRefused('gcloud is not installed; it signs with the KMS key')
        project, location, ring, key, self._version = match.groups()
        # gcloud takes the parts, not the resource name.
        self._key = [f'--project={project}', f'--location={location}', f'--keyring={ring}', f'--key={key}']

    def _gcloud(self, *argv: str) -> None:
        done = subprocess.run(['gcloud', 'kms', *argv, *self._key], capture_output=True, text=True, check=False)
        if done.returncode != 0:
            raise IssueRefused(f'gcloud kms {argv[0]} failed: {done.stderr.strip()}')

    def sign(self, data: bytes | bytearray | memoryview) -> bytes:
        with tempfile.TemporaryDirectory() as directory:
            message, signature = pathlib.Path(directory, 'message'), pathlib.Path(directory, 'signature')
            message.write_bytes(bytes(data))
            self._gcloud(
                'asymmetric-sign',
                f'--version={self._version}',
                f'--input-file={message}',
                f'--signature-file={signature}',
            )
            return signature.read_bytes()

    def public_key(self) -> Ed25519PublicKey:
        with tempfile.TemporaryDirectory() as directory:
            pem = pathlib.Path(directory, 'public.pem')
            self._gcloud('keys', 'versions', 'get-public-key', self._version, f'--output-file={pem}')
            key = serialization.load_pem_public_key(pem.read_bytes())
        if not isinstance(key, Ed25519PublicKey):
            raise IssueRefused('the KMS key is not an Ed25519 key')
        return key

    def private_bytes(self, *_args: object, **_kwargs: object) -> bytes:
        raise IssueRefused('a KMS key cannot be exported')

    def private_bytes_raw(self) -> bytes:
        raise IssueRefused('a KMS key cannot be exported')

    def __copy__(self) -> KmsSigningKey:
        return self

    def __deepcopy__(self, memo: dict[int, object]) -> KmsSigningKey:
        return self


class SigningKey:
    """Ignite Ember's private key, from wherever the issuing machine keeps it."""

    @staticmethod
    def load(key_file: str | None, kms_key: str | None = None) -> Ed25519PrivateKey:
        if kms_key := kms_key or os.environ.get('IGNI_LICENCE_KMS_KEY'):
            return KmsSigningKey(kms_key)
        path = key_file or os.environ.get('IGNI_LICENCE_KEY_FILE')
        if path:
            pem = pathlib.Path(path).expanduser().read_bytes()
        elif os.environ.get('IGNI_LICENCE_KEY'):
            pem = os.environ['IGNI_LICENCE_KEY'].encode('utf-8')
        else:
            raise IssueRefused(
                'no signing key: pass --kms-key or --key-file, or set IGNI_LICENCE_KMS_KEY, '
                'IGNI_LICENCE_KEY_FILE or IGNI_LICENCE_KEY'
            )
        key = serialization.load_pem_private_key(pem, password=None)
        if not isinstance(key, Ed25519PrivateKey):
            raise IssueRefused('the signing key is not an Ed25519 key')
        return key

    @staticmethod
    def inside_a_repository(path: pathlib.Path) -> bool:
        return any((parent / '.git').exists() for parent in [path, *path.parents])


class LicenceIssuer:
    """The three commands."""

    def keygen(self, args: argparse.Namespace) -> int:
        out = pathlib.Path(args.out).expanduser().resolve()
        if SigningKey.inside_a_repository(out.parent):
            raise IssueRefused(
                f'{out.parent} is inside a git working tree; keep the signing key out of every repository'
            )
        if out.exists():
            raise IssueRefused(f'{out} exists; a signing key is never overwritten')
        key = Ed25519PrivateKey.generate()
        out.parent.mkdir(parents=True, exist_ok=True)
        descriptor = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, 'wb') as handle:
            handle.write(
                key.private_bytes(
                    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
                )
            )
        public = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        print(f'Private key written to {out} (mode 600). Keep it offline and backed up.')
        print('Add the public half to RELEASE_KEYS in every copy of app/licence/keys.py')
        print('(igni-server app/services/licence/keys.py) and in igni__cloudvm crates/licence/src/keys.rs:')
        print(f"    '{args.key_id}': '{Base64Url.encode(public)}',")
        return 0

    def issue(self, args: argparse.Namespace) -> int:
        try:
            default_expires = date.fromisoformat(args.expires) if args.expires else None
            modules = dict(
                ModuleSpec.parse(spec, default_expires=default_expires, fmt=args.format) for spec in args.module
            )
        except ValueError as exc:  # a bad date or number; ValidationError is one too
            raise IssueRefused(f'cannot read the modules: {exc}') from exc
        if Module.AUTOPILOT in modules and Module.FACTORY not in modules:
            raise IssueRefused('Autopilot needs the Factory: add --module factory')
        issued = Dates.midnight(date.fromisoformat(args.issued)) if args.issued else datetime.now(timezone.utc)
        try:
            payload = LicencePayload(
                format=args.format,
                licence_id=args.licence_id,
                kind=LicenceKind(args.kind),
                customer=args.customer,
                issued=issued.replace(microsecond=0),
                modules=modules,
            )
        except ValidationError as exc:
            raise IssueRefused(exc.errors()[0]['msg']) from exc
        key = SigningKey.load(args.key_file, args.kms_key)
        if isinstance(key, KmsSigningKey) and args.key_id not in RELEASE_KEYS:
            raise IssueRefused(
                f'--key-id {args.key_id} is not in RELEASE_KEYS; the KMS key signs release licences only'
            )
        signed = LicenceSigner(key, key_id=args.key_id).sign(payload)
        if args.key_id in RELEASE_KEYS:
            # What a customer's release will do with it, before it exists.
            try:
                LicenceVerifier(TrustedKeys.parse(dict(RELEASE_KEYS))).verify(signed)
            except LicenceError as exc:
                raise IssueRefused(
                    f'the signed licence does not verify against RELEASE_KEYS[{args.key_id!r}]: {exc}'
                ) from exc
        out = pathlib.Path(args.out)
        out.write_bytes(signed)
        print(f'{payload.licence_id} for {payload.customer} written to {out}')
        return 0

    def inspect(self, args: argparse.Namespace) -> int:
        raw = pathlib.Path(args.file).read_bytes()
        keys = dict(RELEASE_KEYS) | (load_test_keys() if args.test_key else {})
        try:
            payload = LicenceVerifier(TrustedKeys.parse(keys)).verify(raw)
        except LicenceError as exc:
            print(f'NOT ACCEPTED ({exc.reason}): {exc}')
            return 1
        print(payload.model_dump_json(indent=2))
        now = datetime.now(timezone.utc)
        for module in payload.modules:
            status = LicenceStatus.of(LicenceReading(payload=payload), module, now=now)
            print(f'{module.value:10} {status.state.value:10} {status.message or ""}')
        return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Issue igni licence files (Ignite Ember only).')
    commands = parser.add_subparsers(dest='command', required=True)

    keygen = commands.add_parser('keygen', help='make a new signing key pair')
    keygen.add_argument('--out', required=True, help='where to write the private key (outside any repository)')
    keygen.add_argument('--key-id', required=True, help='the id licences signed with it will name, e.g. ie-2026')

    issue = commands.add_parser('issue', help='sign a licence file')
    issue.add_argument('--kms-key', help='the KMS key version that signs (or IGNI_LICENCE_KMS_KEY)')
    issue.add_argument('--key-file', help='a private key file instead (or IGNI_LICENCE_KEY_FILE / IGNI_LICENCE_KEY)')
    issue.add_argument('--key-id', required=True)
    issue.add_argument('--licence-id', required=True)
    issue.add_argument('--customer', required=True)
    issue.add_argument('--kind', choices=[kind.value for kind in LicenceKind], default=LicenceKind.COMMERCIAL.value)
    issue.add_argument('--issued', help='YYYY-MM-DD; today if omitted')
    issue.add_argument('--expires', help='YYYY-MM-DD for every module without its own @date')
    issue.add_argument(
        '--module',
        action='append',
        required=True,
        help=(
            'format 1: NAME[=USERS][@YYYY-MM-DD]; format 2: NAME[=people:N[,app_vms:N][,grace:N]][@YYYY-MM-DD]; repeat'
        ),
    )
    issue.add_argument(
        '--format',
        type=int,
        choices=[1, 2],
        default=1,
        help='the licence format: 1 names the band users, 2 names it people and binds it',
    )
    issue.add_argument('--out', required=True)

    inspect = commands.add_parser('inspect', help='verify a licence file and say where each module stands')
    inspect.add_argument('file')
    inspect.add_argument('--test-key', action='store_true', help=f'also accept the test key ({TEST_KEY_ID})')

    args = parser.parse_args(argv)
    issuer = LicenceIssuer()
    try:
        return {'keygen': issuer.keygen, 'issue': issuer.issue, 'inspect': issuer.inspect}[args.command](args)
    except IssueRefused as exc:
        print(f'refused: {exc}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
