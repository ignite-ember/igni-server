"""The dangerous guest paths a VM profile's layer may change only when a super admin lists them.

A layer that changes one of these changes how every program, shell or
trust setting works in the workspace: the dynamic linker, the trusted
certificates, every login shell, Python's site configuration, PAM, sudo
and apt. Fleet's builder refuses a layer that adds one the profile does not
list (`docs/service-identity.md` §12.5).
"""

from __future__ import annotations

import re

from app.services.cloud.vm_profile_errors import PrivilegedPathRefused

#: The dangerous set: a file by its path, a directory by its path ending in `/`.
DANGEROUS: tuple[str, ...] = (
    '/etc/ld.so.preload',
    '/etc/ld.so.conf',
    '/etc/ld.so.conf.d/',
    '/etc/ssl/',
    '/usr/local/share/ca-certificates/',
    '/etc/profile',
    '/etc/profile.d/',
    '/etc/bash.bashrc',
    '/etc/environment',
    '/etc/environment.d/',
    '/etc/pam.d/',
    '/etc/sudoers',
    '/etc/sudoers.d/',
    '/etc/security/',
    '/etc/apt/apt.conf.d/',
)

#: `/etc/python3/`, `/etc/python3.12/` and anything under them.
_PYTHON = re.compile(r'^/etc/python3(\.\d+)?/')

#: An absolute path of plain segments: no `.` or `..`, no empty segment, nothing a shell would split.
_PLAIN = re.compile(r'^(/[A-Za-z0-9@_+.,:=~-]+)+/?$')


class PrivilegedPaths:
    """Checking and tidying a profile's `privileged_paths`."""

    @staticmethod
    def dangerous(path: str) -> bool:
        """Whether *path* lies in the dangerous set: equal to a file, or under a directory."""
        if _PYTHON.match(path):
            return True
        return any(path == entry or (entry.endswith('/') and path.startswith(entry)) for entry in DANGEROUS)

    @staticmethod
    def covered(path: str, listed: list[str]) -> bool:
        """Whether *listed* names *path*: equal to an entry, or under a directory entry."""
        return any(path == entry or (entry.endswith('/') and path.startswith(entry)) for entry in listed)

    @classmethod
    def refusal(cls, path: str) -> str | None:
        """Why *path* may not be listed, or None."""
        segments = path.strip('/').split('/')
        if not _PLAIN.match(path) or any(segment in ('.', '..') for segment in segments):
            return f"'{path}' is not an absolute path inside the workspace"
        if not cls.dangerous(path):
            return f"'{path}' is not a privileged path: list only paths under " + ', '.join(
                DANGEROUS + ('/etc/python3*/',)
            )
        return None

    @classmethod
    def checked(cls, paths: list[str]) -> list[str]:
        """*paths* sorted, each once; raises `PrivilegedPathRefused` for one outside the dangerous set."""
        for path in paths:
            reason = cls.refusal(path)
            if reason is not None:
                raise PrivilegedPathRefused(reason)
        return sorted(set(paths))
