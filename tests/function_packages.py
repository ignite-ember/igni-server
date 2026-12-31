"""Function packages as a service would upload them, whole and broken."""

from __future__ import annotations

import gzip
import io
import json
import tarfile

CODE = 'def client_balance(call, client_id):\n    return {"balance": "0"}\n'
PROJECT = '[project]\nname = "finance"\nversion = "1"\nrequires-python = ">=3.12"\ndependencies = ["psycopg"]\n'
INDEX = '{ registry = "https://pypi.org/simple" }'
HASH = 'sha256:' + 'a' * 64
ADDRESS = {'host': 'finance-db.acme.internal', 'port': 5432}


def manifest(**changed: object) -> dict[str, object]:
    return {
        'schema': 1,
        'name': 'finance',
        'handlers': ['client_balance'],
        'addresses': [ADDRESS],
        'secrets': ['FINANCE_DB_URL'],
        'apt': [],
        'memory_mb': 256,
        'timeout_s': 10,
        'max_output_kb': 256,
        **changed,
    }


def wheel(name: str, tags: str, digest: str | None = HASH) -> str:
    pinned = f', hash = "{digest}"' if digest else ''
    return f'{{ url = "https://files.example.com/{name.replace("-", "_")}-1.0-{tags}.whl"{pinned} }}'


def library(name: str, *, source: str = INDEX, wheels: list[str] | None = None, more: str = '') -> str:
    listed = ', '.join([wheel(name, 'py3-none-any')] if wheels is None else wheels)
    return f'[[package]]\nname = "{name}"\nversion = "1.0"\nsource = {source}\n{more}wheels = [{listed}]\n'


def lock(*libraries: str, needs: str = '{ name = "psycopg" }', project: str = 'finance') -> str:
    root = f'[[package]]\nname = "{project}"\nversion = "1"\nsource = {{ virtual = "." }}\ndependencies = [{needs}]\n'
    return '\n'.join(['version = 1', 'requires-python = ">=3.12"', root, *(libraries or (library('psycopg'),))])


def files(**changed: str | None) -> dict[str, str]:
    """The four files by their stem; `None` leaves one out."""
    whole = {'function': json.dumps(manifest()), 'main': CODE, 'pyproject': PROJECT, 'uv': lock()}
    names = {'function': 'function.json', 'main': 'main.py', 'pyproject': 'pyproject.toml', 'uv': 'uv.lock'}
    return {names[stem]: body for stem, body in {**whole, **changed}.items() if body is not None}


def archive(content: dict[str, str], *members: tarfile.TarInfo) -> bytes:
    tar_bytes = io.BytesIO()
    with tarfile.open(fileobj=tar_bytes, mode='w') as tar:
        for name, body in content.items():
            info = tarfile.TarInfo(name)
            info.size = len(body.encode())
            tar.addfile(info, io.BytesIO(body.encode()))
        for member in members:
            tar.addfile(member)
    return gzip.compress(tar_bytes.getvalue(), mtime=0)


def package(**changed: str | None) -> bytes:
    return archive(files(**changed))


def described(**changed: object) -> bytes:
    """A whole package whose `function.json` says this."""
    return package(function=json.dumps(manifest(**changed)))
