"""`uv.lock`, held to what Fleet installs: ready-made wheels from a package index, each pinned by its hash.

Nothing is built from source, fetched from a repository or read from a path,
so what runs is what the lock names. A library only another system needs
(`pywin32`, say) may have no Linux wheel: only what this Python on Linux would
install is held to having one.
"""

from __future__ import annotations

from collections.abc import Iterator
import re
import tomllib
from typing import ClassVar
from urllib.parse import unquote, urlsplit

from packaging.markers import InvalidMarker, Marker, UndefinedComparison, UndefinedEnvironmentName
from packaging.tags import compatible_tags, cpython_tags, Tag
from packaging.utils import canonicalize_name, InvalidWheelFilename, parse_wheel_filename
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.services.functions.errors import PackageRefused

_SHA256 = re.compile(r'sha256:[0-9a-f]{64}')


class _Read(BaseModel):
    model_config = ConfigDict(extra='ignore', populate_by_name=True)


class LockedFile(_Read):
    url: str | None = None
    filename: str | None = None
    hash: str | None = None

    @property
    def name(self) -> str:
        return self.filename or unquote(urlsplit(self.url or '').path.rsplit('/', 1)[-1])


class LockedDependency(_Read):
    name: str
    version: str | None = None
    marker: str | None = None
    extra: list[str] = Field(default_factory=list)


class LockedPackage(_Read):
    name: str
    version: str | None = None
    source: dict[str, str]
    dependencies: list[LockedDependency] = Field(default_factory=list)
    optional: dict[str, list[LockedDependency]] = Field(default_factory=dict, alias='optional-dependencies')
    sdist: LockedFile | None = None
    wheels: list[LockedFile] = Field(default_factory=list)

    @property
    def label(self) -> str:
        return f'{self.name} {self.version}' if self.version else self.name

    @property
    def is_project(self) -> bool:
        """The package itself: uv lists it beside its libraries, at the lock's own folder."""
        return self.source in ({'virtual': '.'}, {'editable': '.'})


class LinuxTarget:
    """The Python and the system Fleet's function image has: CPython 3.12 on 64-bit Intel Linux with glibc."""

    PYTHON: ClassVar[tuple[int, int]] = (3, 12)
    #: The newest glibc a wheel may ask for: Ubuntu 24.04's.
    GLIBC_MINOR: ClassVar[int] = 39
    MARKERS: ClassVar[dict[str, str]] = {
        'implementation_name': 'cpython',
        'implementation_version': '3.12.3',
        'os_name': 'posix',
        'platform_machine': 'x86_64',
        'platform_python_implementation': 'CPython',
        'platform_release': '',
        'platform_system': 'Linux',
        'platform_version': '',
        'python_full_version': '3.12.3',
        'python_version': '3.12',
        'sys_platform': 'linux',
        'extra': '',
    }

    def __init__(self) -> None:
        platforms = [f'manylinux_2_{minor}_x86_64' for minor in range(self.GLIBC_MINOR, 4, -1)]
        platforms += ['manylinux2014_x86_64', 'manylinux2010_x86_64', 'manylinux1_x86_64', 'linux_x86_64']
        self._tags: frozenset[Tag] = frozenset(
            [
                *cpython_tags(self.PYTHON, abis=['cp312'], platforms=platforms),
                *compatible_tags(self.PYTHON, interpreter='cp312', platforms=platforms),
            ]
        )

    def wants(self, dependency: LockedDependency) -> bool:
        if dependency.marker is None:
            return True
        try:
            return Marker(dependency.marker).evaluate(self.MARKERS)
        except (InvalidMarker, UndefinedComparison, UndefinedEnvironmentName) as exc:
            raise PackageRefused(f'uv.lock: the marker of {dependency.name} does not read: {exc}') from exc

    def runs(self, wheel: LockedFile) -> bool:
        try:
            _name, _version, _build, tags = parse_wheel_filename(wheel.name)
        except InvalidWheelFilename:
            return False
        return not self._tags.isdisjoint(tags)


class LockedPackages:
    """Every library of one `uv.lock`."""

    def __init__(self, packages: list[LockedPackage], *, target: LinuxTarget | None = None) -> None:
        self._target = target or LinuxTarget()
        projects = [package for package in packages if package.is_project]
        if len(projects) != 1:
            raise PackageRefused('uv.lock does not list the package itself: run `uv lock` beside pyproject.toml')
        self.project = projects[0]
        self._libraries = [package for package in packages if not package.is_project]

    @classmethod
    def read(cls, raw: str) -> LockedPackages:
        try:
            lock = tomllib.loads(raw)
            packages = [LockedPackage.model_validate(entry) for entry in lock.get('package', [])]
        except (tomllib.TOMLDecodeError, ValidationError, TypeError, RecursionError) as exc:
            raise PackageRefused('uv.lock does not read: run `uv lock` again') from exc
        if lock.get('version') != 1:
            raise PackageRefused('uv.lock is of a version igni does not know')
        return cls(packages)

    def check(self) -> None:
        for library in self._libraries:
            self._from_an_index(library)
            self._pinned(library)
        for library in self._installed():
            if not any(self._target.runs(wheel) for wheel in library.wheels):
                raise PackageRefused(
                    f'{library.label} has no ready-made wheel for Python 3.12 on 64-bit Linux, '
                    'and igni builds nothing from source'
                )

    @staticmethod
    def _from_an_index(library: LockedPackage) -> None:
        index = urlsplit(library.source.get('registry', ''))
        if set(library.source) != {'registry'} or index.scheme != 'https' or not index.hostname:
            kind = ', '.join(sorted(library.source)) or 'nowhere'
            raise PackageRefused(f'{library.label} comes from {kind}: only packages of an https index are installed')
        if index.username is not None or index.password is not None:
            raise PackageRefused(f'{library.label} comes from an index whose address holds a sign-in')

    @staticmethod
    def _pinned(library: LockedPackage) -> None:
        files = [*library.wheels, *([library.sdist] if library.sdist is not None else [])]
        if not files or not all(_SHA256.fullmatch(file.hash or '') for file in files):
            raise PackageRefused(f'{library.label} has no SHA-256 hash in uv.lock')

    def _installed(self) -> Iterator[LockedPackage]:
        """What the target installs: reached from the package over the dependencies its markers want."""
        seen: set[tuple[str, str]] = set()
        waiting = list(self.project.dependencies)
        while waiting:
            wanted = waiting.pop()
            if not self._target.wants(wanted):
                continue
            for library in self._named(wanted):
                for part in ('', *wanted.extra):
                    if (library.label, part) in seen:
                        continue
                    seen.add((library.label, part))
                    waiting.extend(library.optional.get(part, []) if part else library.dependencies)
                    if not part:
                        yield library

    def _named(self, wanted: LockedDependency) -> list[LockedPackage]:
        name = canonicalize_name(wanted.name)
        found = [
            library
            for library in self._libraries
            if canonicalize_name(library.name) == name and wanted.version in (None, library.version)
        ]
        if not found:
            raise PackageRefused(f'uv.lock needs {wanted.name} and does not list it: run `uv lock` again')
        return found
