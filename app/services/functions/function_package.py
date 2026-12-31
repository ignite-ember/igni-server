"""An uploaded function package: a `.tar.gz` read in memory and checked, never unpacked to disk and never run.

igni refuses what could not run or could reach outside the package. It does
not judge what the code does: the machine it runs in limits that, and
reviewing it is the job of the service that uploads it.
"""

from __future__ import annotations

import ast
import gzip
import hashlib
import io
import json
import tarfile
import tomllib
from typing import ClassVar
import zlib

from packaging.utils import canonicalize_name
from pydantic import ValidationError

from app.api.base_v1.schema.function_manifest import FunctionManifest
from app.services.functions.errors import PackageRefused
from app.services.functions.locked_packages import LockedPackages

MANIFEST, CODE, PROJECT, LOCK = 'function.json', 'main.py', 'pyproject.toml', 'uv.lock'


class FunctionPackage:
    """One package that passed every check."""

    #: The largest archive, as uploaded.
    MAX_BYTES: ClassVar[int] = 1024 * 1024
    #: The most it may expand to, and the most files it may hold.
    MAX_UNPACKED_BYTES: ClassVar[int] = 8 * 1024 * 1024
    MAX_FILES: ClassVar[int] = 500

    def __init__(self, content: bytes) -> None:
        """Raises `PackageRefused`, saying what is wrong."""
        if len(content) > self.MAX_BYTES:
            raise PackageRefused(f'A package may be at most {self.MAX_BYTES} bytes')
        self.content = content
        self.sha256 = hashlib.sha256(content).hexdigest()
        self._files = self._read(self._unpacked(content))
        self.manifest = self._manifest()
        self._handlers()
        self._libraries()

    @classmethod
    def _unpacked(cls, content: bytes) -> bytes:
        """The tar, expanded no further than the limit: a small archive may hold gigabytes."""
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(content)) as archive:
                tar = archive.read(cls.MAX_UNPACKED_BYTES + 1)
        except (OSError, EOFError, zlib.error) as exc:
            raise PackageRefused('The package is not a .tar.gz archive') from exc
        if len(tar) > cls.MAX_UNPACKED_BYTES:
            raise PackageRefused(f'The package unpacks to more than {cls.MAX_UNPACKED_BYTES} bytes')
        return tar

    @classmethod
    def _read(cls, unpacked: bytes) -> dict[str, bytes]:
        files: dict[str, bytes] = {}
        try:
            with tarfile.open(fileobj=io.BytesIO(unpacked), mode='r:') as tar:
                for member in tar:
                    path = cls._path(member)
                    if member.isdir():
                        continue
                    if not member.isfile() or member.issparse():
                        raise PackageRefused(f'{member.name} is a link or a device: a package holds plain files only')
                    if path in files:
                        raise PackageRefused(f'{path} is in the package twice')
                    if len(files) == cls.MAX_FILES:
                        raise PackageRefused(f'A package holds at most {cls.MAX_FILES} files')
                    extracted = tar.extractfile(member)
                    files[path] = extracted.read() if extracted is not None else b''
        except (tarfile.TarError, EOFError, OSError, ValueError) as exc:
            raise PackageRefused('The package is not a .tar.gz archive') from exc
        return files

    @staticmethod
    def _path(member: tarfile.TarInfo) -> str:
        parts = [part for part in member.name.split('/') if part not in ('', '.')]
        if (
            member.name.startswith('/')
            or '..' in parts
            or '\\' in member.name
            or not member.name.isprintable()
            or not (parts or member.isdir())
        ):
            raise PackageRefused(f'{member.name!r} is a path outside the package')
        return '/'.join(parts)

    def _text(self, name: str) -> str:
        raw = self._files.get(name)
        if raw is None:
            raise PackageRefused(f'The package has no {name} at its root')
        try:
            return raw.decode('utf-8')
        except UnicodeDecodeError as exc:
            raise PackageRefused(f'{name} is not UTF-8 text') from exc

    def _manifest(self) -> FunctionManifest:
        try:
            return FunctionManifest.model_validate(json.loads(self._text(MANIFEST)))
        except (json.JSONDecodeError, RecursionError) as exc:
            raise PackageRefused(f'{MANIFEST} is not JSON') from exc
        except ValidationError as exc:
            wrong = '; '.join(
                f'{".".join(str(part) for part in error["loc"])}: {error["msg"].removeprefix("Value error, ")}'
                for error in exc.errors()
            )
            raise PackageRefused(f'{MANIFEST}: {wrong}') from exc

    def _handlers(self) -> None:
        """Each handler is a plain function of `main.py` that takes the call. Parsed, never imported."""
        try:
            tree = ast.parse(self._text(CODE))
        except (SyntaxError, ValueError, RecursionError, MemoryError) as exc:
            raise PackageRefused(f'{CODE} is not Python: {exc}') from exc
        defined = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}
        for handler in self.manifest.handlers:
            function = defined.get(handler)
            if function is None:
                raise PackageRefused(f'{CODE} has no function {handler}')
            if not (function.args.posonlyargs or function.args.args or function.args.vararg):
                raise PackageRefused(f'{handler} in {CODE} takes no argument: its first is the call')

    def _libraries(self) -> None:
        try:
            name = tomllib.loads(self._text(PROJECT))['project']['name']
        except (tomllib.TOMLDecodeError, KeyError, TypeError, RecursionError) as exc:
            raise PackageRefused(f'{PROJECT} does not name its project') from exc
        locked = LockedPackages.read(self._text(LOCK))
        if canonicalize_name(str(name)) != canonicalize_name(locked.project.name):
            raise PackageRefused(f'{LOCK} is of another project than {PROJECT}: run `uv lock` again')
        locked.check()
