"""What a function package must be: plain files, handlers that exist, exact addresses, pinned ready-made libraries.

Read in memory and parsed; nothing in it is unpacked to disk or run.
"""

from __future__ import annotations

import gzip
import json
import tarfile

import pytest

from app.services.functions.errors import PackageRefused
from app.services.functions.function_package import FunctionPackage
from tests.function_packages import archive, described, files, HASH, library, lock, package, wheel


def refused(content: bytes) -> str:
    with pytest.raises(PackageRefused) as refusal:
        FunctionPackage(content)
    return str(refusal.value)


def link(name: str, kind: bytes, target: str) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name)
    info.type, info.linkname = kind, target
    return info


class TestAWholePackage:
    def test_it_is_read(self):
        kept = FunctionPackage(package())
        assert (kept.manifest.name, kept.manifest.handlers) == ('finance', ['client_balance'])
        assert [str(address) for address in kept.manifest.addresses] == ['finance-db.acme.internal:5432']

    def test_what_it_leaves_out_has_a_default(self):
        least = package(function=json.dumps({'schema': 1, 'name': 'finance', 'handlers': ['client_balance']}))
        said = FunctionPackage(least).manifest
        assert (said.memory_mb, said.timeout_s, said.max_output_kb) == (256, 10, 256)
        assert (said.addresses, said.secrets, said.apt) == ([], [], [])

    def test_folders_and_other_files_may_be_in_it(self):
        folder = tarfile.TarInfo('./queries')
        folder.type = tarfile.DIRTYPE
        whole = {f'./{name}': body for name, body in files().items()}
        FunctionPackage(archive({**whole, './queries/balance.sql': 'select 1'}, folder))


class TestTheArchive:
    @pytest.mark.parametrize('kind', [tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.CHRTYPE, tarfile.FIFOTYPE])
    def test_nothing_but_plain_files(self, kind):
        assert refused(archive(files(), link('passwd', kind, '/etc/passwd'))) == (
            'passwd is a link or a device: a package holds plain files only'
        )

    @pytest.mark.parametrize('path', ['../main.py', '/main.py', 'a/../../b', 'a\\b', 'a\nb'])
    def test_no_path_outside_itself(self, path):
        assert 'is a path outside the package' in refused(archive({**files(), path: 'x'}))

    def test_no_file_twice(self):
        assert refused(archive({**files(), './main.py': 'x'})) == 'main.py is in the package twice'

    def test_not_too_large_as_sent_or_unpacked(self):
        assert refused(b'x' * (FunctionPackage.MAX_BYTES + 1)) == 'A package may be at most 1048576 bytes'
        zeros = gzip.compress(b'\0' * (FunctionPackage.MAX_UNPACKED_BYTES + 1))
        assert len(zeros) < FunctionPackage.MAX_BYTES
        assert refused(zeros) == 'The package unpacks to more than 8388608 bytes'

    def test_not_too_many_files(self):
        many = {f'f{n}': '' for n in range(FunctionPackage.MAX_FILES)}
        assert refused(archive({**files(), **many})) == 'A package holds at most 500 files'

    @pytest.mark.parametrize(
        'content',
        [b'', b'not gzip', gzip.compress(b'not tar' * 200), package()[:-20]],
        ids=['empty', 'not gzip', 'not tar', 'cut short'],  # the archives carry the time, which would be in the name
    )
    def test_a_real_archive(self, content):
        assert refused(content) == 'The package is not a .tar.gz archive'

    @pytest.mark.parametrize(
        'stem, name',
        [('function', 'function.json'), ('main', 'main.py'), ('pyproject', 'pyproject.toml'), ('uv', 'uv.lock')],
    )
    def test_each_file_it_must_have(self, stem, name):
        assert refused(package(**{stem: None})) == f'The package has no {name} at its root'


class TestTheManifest:
    @pytest.mark.parametrize(
        'changed, why',
        [
            ({'schema': 2}, 'function.json: schema: Input should be 1'),
            ({'handler': 'x'}, 'function.json: handler: Extra inputs are not permitted'),
            ({'name': 'Finance DB'}, 'function.json: name: '),
            ({'handlers': []}, 'function.json: handlers: '),
            ({'handlers': ['_private']}, "function.json: handlers: '_private' cannot be the name of a handler"),
            ({'handlers': ['class']}, "function.json: handlers: 'class' cannot be the name of a handler"),
            ({'secrets': ['A', 'A']}, 'function.json: secrets: names something twice'),
            ({'secrets': ['PATH']}, "function.json: secrets: 'PATH': PATH is reserved"),
            ({'apt': ['curl=1.0']}, "function.json: apt: 'curl=1.0' is not the name of a Debian package"),
            ({'apt': ['--allow-unauthenticated']}, 'function.json: apt: '),
            ({'memory_mb': 1025}, 'function.json: memory_mb: '),
            ({'timeout_s': 121}, 'function.json: timeout_s: '),
        ],
    )
    def test_each_field(self, changed, why):
        assert refused(described(**changed)).startswith(why)

    @pytest.mark.parametrize(
        'host', ['*.acme.com', '10.0.0.0/8', 'https://acme.com', '127.0.0.1', '169.254.169.254', 'localhost', '::1']
    )
    def test_an_address_is_one_system(self, host):
        assert refused(described(addresses=[{'host': host, 'port': 443}])).startswith(
            'function.json: addresses.0.host: '
        )

    def test_it_is_json(self):
        assert refused(package(function='{')) == 'function.json is not JSON'


class TestTheCode:
    @pytest.mark.parametrize(
        'code',
        [
            'def other(call): ...',
            'client_balance = 1',
            'async def client_balance(call): ...',
            'class A:\n    def client_balance(call): ...',
            'from other import client_balance',
        ],
    )
    def test_a_handler_without_a_function(self, code):
        assert refused(package(main=code)) == 'main.py has no function client_balance'

    def test_a_handler_takes_the_call(self):
        assert 'its first is the call' in refused(package(main='def client_balance(): ...'))

    @pytest.mark.parametrize('code', ['def (', '(' * 5000 + ')' * 5000, 'x = "\0"'])
    def test_it_is_python(self, code):
        assert refused(package(main=code)).startswith('main.py is not Python')

    def test_it_is_never_run(self):
        FunctionPackage(package(main='raise SystemExit\ndef client_balance(call): ...'))


class TestTheLibraries:
    def test_one_without_a_hash(self):
        loose = library('psycopg', wheels=[wheel('psycopg', 'py3-none-any', None)])
        assert refused(package(uv=lock(loose))) == 'psycopg 1.0 has no SHA-256 hash in uv.lock'

    def test_one_with_a_weaker_hash(self):
        weak = library('psycopg', wheels=[wheel('psycopg', 'py3-none-any', 'md5:' + 'a' * 32)])
        assert refused(package(uv=lock(weak))) == 'psycopg 1.0 has no SHA-256 hash in uv.lock'

    @pytest.mark.parametrize(
        'source, kind',
        [
            ('{ git = "https://github.com/a/b?rev=1#abc" }', 'git'),
            ('{ path = "../psycopg.whl" }', 'path'),
            ('{ directory = "../psycopg" }', 'directory'),
            ('{ editable = "../psycopg" }', 'editable'),
            ('{ url = "https://example.com/psycopg.whl" }', 'url'),
            ('{ registry = "http://pypi.example.com/simple" }', 'registry'),
            ('{ registry = "../wheels" }', 'registry'),
        ],
    )
    def test_one_from_anywhere_but_an_index(self, source, kind):
        assert refused(package(uv=lock(library('psycopg', source=source)))) == (
            f'psycopg 1.0 comes from {kind}: only packages of an https index are installed'
        )

    def test_an_index_that_needs_a_sign_in(self):
        signed = library('psycopg', source='{ registry = "https://me:secret@pypi.example.com/simple" }')
        said = refused(package(uv=lock(signed)))
        assert said == 'psycopg 1.0 comes from an index whose address holds a sign-in'

    @pytest.mark.parametrize(
        'tags',
        [
            'cp312-cp312-macosx_11_0_arm64',
            'cp312-cp312-win_amd64',
            'cp312-cp312-manylinux_2_17_aarch64',
            'cp312-cp312-musllinux_1_2_x86_64',
            'cp313-cp313-manylinux_2_17_x86_64',
            'cp312-cp312-manylinux_2_99_x86_64',
        ],
    )
    def test_one_without_a_wheel_for_the_image(self, tags):
        other = library('psycopg', wheels=[wheel('psycopg', tags)])
        assert refused(package(uv=lock(other))).startswith('psycopg 1.0 has no ready-made wheel for Python 3.12')

    def test_one_with_only_its_source(self):
        source = f'sdist = {{ url = "https://files.example.com/psycopg-1.0.tar.gz", hash = "{HASH}" }}\n'
        assert 'has no ready-made wheel' in refused(package(uv=lock(library('psycopg', wheels=[], more=source))))

    @pytest.mark.parametrize(
        'tags',
        [
            'cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64',
            'cp39-abi3-manylinux_2_28_x86_64',
            'py2.py3-none-any',
        ],
    )
    def test_one_the_image_can_install(self, tags):
        FunctionPackage(package(uv=lock(library('psycopg', wheels=[wheel('psycopg', tags)]))))

    def test_one_only_windows_needs_may_have_no_linux_wheel(self):
        needs = 'dependencies = [{ name = "pywin32", marker = "sys_platform == \'win32\'" }]\n'
        windows = library('pywin32', wheels=[wheel('pywin32', 'cp312-cp312-win_amd64')])
        FunctionPackage(package(uv=lock(library('psycopg', more=needs), windows)))
        unpinned = library('pywin32', wheels=[wheel('pywin32', 'cp312-cp312-win_amd64', None)])
        assert 'pywin32 1.0 has no SHA-256' in refused(package(uv=lock(library('psycopg', more=needs), unpinned)))

    def test_one_an_extra_brings_is_held_to_it_too(self):
        extra = '[package.optional-dependencies]\nbinary = [{ name = "psycopg-binary" }]\n'
        first = library('psycopg') + extra
        binary = library('psycopg-binary', wheels=[wheel('psycopg-binary', 'cp312-cp312-win_amd64')])
        FunctionPackage(package(uv=lock(first, binary)))
        wanted = lock(first, binary, needs='{ name = "psycopg", extra = ["binary"] }')
        assert refused(package(uv=wanted)).startswith('psycopg-binary 1.0 has no ready-made wheel')

    @pytest.mark.parametrize(
        'locked, why',
        [
            ('[[', 'uv.lock does not read'),
            ('version = 9\n' + lock().split('\n', 1)[1], 'uv.lock is of a version igni does not know'),
            ('version = 1\n' + library('psycopg'), 'uv.lock does not list the package itself'),
            (lock(library('other')), 'uv.lock needs psycopg and does not list it'),
            (lock(project='billing'), 'uv.lock is of another project than pyproject.toml'),
        ],
    )
    def test_a_lock_that_is_not_the_packages(self, locked, why):
        assert refused(package(uv=locked)).startswith(why)

    def test_a_project_without_a_name(self):
        assert refused(package(pyproject='[tool.x]')) == 'pyproject.toml does not name its project'
