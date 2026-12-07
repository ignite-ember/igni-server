"""A release comes from main, or from the hotfix branch of its minor.

A patch release must be able to ship without the unreleased work main has
taken since the last tag: 0.14.3 is v0.14.2 and a Fleet pin, not v0.14.2
and the capacity wave. So `release.yml` takes a ref from
`release/<major>.<minor>.x` as well as from main, and `cd.yml` runs the
tests on that branch's pushes, so the release can refuse a commit they did
not pass. docs/RELEASING.md, "A hotfix release".

The guard is the `resolve` step of the release workflow. These tests run
that step, as written in the workflow, against real git repositories:

* a tag on main is released from main, as before;
* a tag on `release/0.14.x`, cut from `v0.14.2`, is released from it;
* a tag anywhere else, on a branch cut from something that is not a
  release tag of the minor, on a branch that took main's later work, or
  one that does not bump the version, is refused;
* `:latest` stays on a newer release than a hotfix of an older minor.
"""

from __future__ import annotations

import os
import pathlib
import subprocess
import sys

import pytest
import yaml

_ROOT = pathlib.Path(__file__).resolve().parent.parent
_RELEASE = _ROOT / '.github/workflows/release.yml'
_CD = _ROOT / '.github/workflows/cd.yml'


def _workflow(path: pathlib.Path) -> dict:
    return yaml.safe_load(path.read_text())


def _step(job: str, name: str) -> dict:
    for step in _workflow(_RELEASE)['jobs'][job].get('steps') or []:
        if step.get('name') == name or step.get('id') == name:
            return step
    raise AssertionError(f'release.yml job {job!r} has no step {name!r}')


def _git(cwd: pathlib.Path, *args: str) -> str:
    env = {
        **os.environ,
        'GIT_AUTHOR_NAME': 'igni',
        'GIT_AUTHOR_EMAIL': 'igni@example.invalid',
        'GIT_COMMITTER_NAME': 'igni',
        'GIT_COMMITTER_EMAIL': 'igni@example.invalid',
        'GIT_CONFIG_GLOBAL': os.devnull,
        'GIT_CONFIG_NOSYSTEM': '1',
    }
    return subprocess.run(['git', *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout.strip()


class _Upstream:
    """A stand-in for ignite-ember/igni-server: commits, branches and tags."""

    def __init__(self, path: pathlib.Path) -> None:
        self.path = path
        path.mkdir()
        _git(path, 'init', '--quiet', '--initial-branch=main')
        self.commit('0.14.2', 'the release before')
        _git(path, 'tag', 'v0.14.2')

    def commit(self, version: str, message: str) -> str:
        (self.path / 'pyproject.toml').write_text(f'[project]\nname = "igni"\nversion = "{version}"\n')
        with (self.path / 'log').open('a') as log:
            log.write(message + '\n')
        _git(self.path, 'add', 'pyproject.toml', 'log')
        _git(self.path, 'commit', '--quiet', '-m', message)
        return _git(self.path, 'rev-parse', 'HEAD')

    def branch(self, name: str, start: str) -> None:
        _git(self.path, 'checkout', '--quiet', '-b', name, start)

    def checkout(self, name: str) -> None:
        _git(self.path, 'checkout', '--quiet', name)

    def tag(self, name: str) -> None:
        _git(self.path, 'tag', name)


@pytest.fixture
def upstream(tmp_path: pathlib.Path) -> _Upstream:
    """main moved on past v0.14.2 with work that is not to be released yet."""
    repo = _Upstream(tmp_path / 'upstream')
    repo.commit('0.14.2', 'the capacity wave, unreleased')
    return repo


def _resolve(upstream: _Upstream, tmp_path: pathlib.Path, ref: str) -> tuple[int, dict[str, str], str]:
    """Run the workflow's resolve step on a checkout of *ref*, as the runner does."""
    work = tmp_path / 'work'
    # actions/checkout with fetch-depth 0: every branch as origin/<name>, every tag.
    _git(tmp_path, 'clone', '--quiet', '--no-checkout', str(upstream.path), str(work))
    _git(work, 'checkout', '--quiet', '--detach', ref)
    shim = tmp_path / 'bin'
    shim.mkdir()
    # The runner's python3 has tomllib; this one's might not.
    (shim / 'python3').symlink_to(sys.executable)
    output = tmp_path / 'github_output'
    output.write_text('')
    script = _step('resolve', 'resolve')['run']
    result = subprocess.run(
        ['bash', '-e', '-o', 'pipefail', '-c', script],
        cwd=work,
        env={
            **os.environ,
            'PATH': f'{shim}{os.pathsep}{os.environ["PATH"]}',
            'REF': ref,
            'GITHUB_OUTPUT': str(output),
            'GIT_CONFIG_GLOBAL': os.devnull,
            'GIT_CONFIG_NOSYSTEM': '1',
        },
        capture_output=True,
        text=True,
    )
    outputs = dict(line.split('=', 1) for line in output.read_text().splitlines() if '=' in line)
    return result.returncode, outputs, result.stdout + result.stderr


def _hotfix(upstream: _Upstream, version: str = '0.14.3') -> str:
    """release/0.14.x cut from v0.14.2, a fix and the patch bump on it."""
    upstream.branch('release/0.14.x', 'v0.14.2')
    upstream.commit('0.14.2', 'the fix, cherry-picked')
    sha = upstream.commit(version, f'Release {version}')
    upstream.checkout('main')
    return sha


class TestFromMain:
    def test_a_tag_on_main_is_released_from_main(self, upstream, tmp_path):
        upstream.commit('0.15.0', 'Release 0.15.0')
        upstream.tag('v0.15.0')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.15.0')
        assert code == 0, log
        assert outputs['branch'] == 'main'
        assert outputs['version'] == '0.15.0'
        assert outputs['latest'] == 'true'
        assert outputs['sha'] == _git(upstream.path, 'rev-parse', 'v0.15.0^{commit}')

    def test_a_tag_that_is_not_its_version_is_refused(self, upstream, tmp_path):
        upstream.tag('v0.15.0')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.15.0')
        assert code != 0
        assert 'a release tag is v<version>' in log
        assert not outputs


class TestFromAHotfixBranch:
    def test_a_tag_on_the_hotfix_branch_is_released_from_it(self, upstream, tmp_path):
        _hotfix(upstream)
        upstream.checkout('release/0.14.x')
        upstream.tag('v0.14.3')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.14.3')
        assert code == 0, log
        assert outputs['branch'] == 'release/0.14.x'
        assert outputs['version'] == '0.14.3'
        assert outputs['latest'] == 'true'

    def test_a_hotfix_older_than_the_newest_release_leaves_latest(self, upstream, tmp_path):
        upstream.commit('0.15.0', 'Release 0.15.0')
        upstream.tag('v0.15.0')
        sha = _hotfix(upstream)
        code, outputs, log = _resolve(upstream, tmp_path, sha)
        assert code == 0, log
        assert outputs['branch'] == 'release/0.14.x'
        assert outputs['latest'] == 'false'

    def test_a_branch_cut_from_a_later_release_tag_of_the_minor_is_released(self, upstream, tmp_path):
        """release/0.14.x after 0.14.3: 0.14.4 holds v0.14.3, still nothing of main's."""
        _hotfix(upstream)
        upstream.checkout('release/0.14.x')
        upstream.tag('v0.14.3')
        upstream.commit('0.14.4', 'Release 0.14.4')
        upstream.tag('v0.14.4')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.14.4')
        assert code == 0, log
        assert outputs['branch'] == 'release/0.14.x'

    def test_a_tag_on_any_other_branch_is_refused(self, upstream, tmp_path):
        upstream.branch('release/0.14.3', 'v0.14.2')
        upstream.commit('0.14.3', 'Release 0.14.3, never merged')
        upstream.tag('v0.14.3')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.14.3')
        assert code != 0
        assert 'there is no release/0.14.x branch' in log
        assert not outputs

    def test_a_commit_not_merged_into_the_hotfix_branch_is_refused(self, upstream, tmp_path):
        _hotfix(upstream)
        upstream.branch('fix/unmerged', 'release/0.14.x')
        upstream.commit('0.14.4', 'Release 0.14.4, a pull request still open')
        upstream.tag('v0.14.4')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.14.4')
        assert code != 0
        assert 'on neither main nor release/0.14.x' in log
        assert not outputs

    def test_a_hotfix_branch_that_took_mains_later_work_is_refused(self, upstream, tmp_path):
        upstream.branch('release/0.14.x', 'v0.14.2')
        _git(upstream.path, 'merge', '--quiet', '--no-edit', 'main')
        upstream.commit('0.14.3', 'Release 0.14.3, with the capacity wave')
        upstream.tag('v0.14.3')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.14.3')
        assert code != 0
        assert 'which is not a v0.14.* release tag' in log
        assert not outputs

    def test_a_hotfix_branch_cut_from_an_untagged_commit_is_refused(self, upstream, tmp_path):
        upstream.branch('release/0.14.x', 'main')
        upstream.commit('0.14.3', 'Release 0.14.3')
        upstream.tag('v0.14.3')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.14.3')
        assert code != 0
        assert 'which is not a v0.14.* release tag' in log

    def test_a_hotfix_branch_cut_from_another_minor_is_refused(self, upstream, tmp_path):
        """release/0.15.x cut from v0.14.2 is not a branch of 0.15."""
        upstream.branch('release/0.15.x', 'v0.14.2')
        upstream.commit('0.15.1', 'Release 0.15.1')
        upstream.tag('v0.15.1')
        code, outputs, log = _resolve(upstream, tmp_path, 'v0.15.1')
        assert code != 0
        assert 'which is not a v0.15.* release tag' in log

    def test_a_hotfix_that_does_not_bump_the_version_is_refused(self, upstream, tmp_path):
        sha = _hotfix(upstream, version='0.14.2')
        code, outputs, log = _resolve(upstream, tmp_path, sha)
        assert code != 0
        assert 'not newer than v0.14.2' in log
        assert not outputs


class TestTheTestsPassedOnTheBranch:
    """The CD run the release asks for is on the branch the commit is on."""

    def _run(self, tmp_path: pathlib.Path, branch: str, count: str) -> tuple[int, str, str]:
        shim = tmp_path / 'bin'
        shim.mkdir()
        calls = tmp_path / 'gh-calls'
        (shim / 'gh').write_text(f'#!/bin/sh\nprintf "%s\\n" "$*" >> "{calls}"\necho {count}\n')
        (shim / 'gh').chmod(0o755)
        script = _step('resolve', 'The tests passed on this commit')['run']
        result = subprocess.run(
            ['bash', '-e', '-o', 'pipefail', '-c', script],
            cwd=tmp_path,
            env={**os.environ, 'PATH': f'{shim}{os.pathsep}{os.environ["PATH"]}', 'SHA': 'abc123', 'BRANCH': branch},
            capture_output=True,
            text=True,
        )
        return result.returncode, calls.read_text(), result.stdout + result.stderr

    def test_it_asks_for_a_cd_run_on_the_hotfix_branch(self, tmp_path):
        code, calls, log = self._run(tmp_path, 'release/0.14.x', '1')
        assert code == 0, log
        assert 'cd.yml/runs?head_sha=abc123&branch=release/0.14.x&event=push&status=success' in calls

    def test_no_successful_run_on_the_branch_is_refused(self, tmp_path):
        code, calls, log = self._run(tmp_path, 'main', '0')
        assert code != 0
        assert 'branch=main' in calls
        assert 'No successful CD run on main for abc123' in log

    def test_the_branch_comes_from_resolve(self):
        env = _step('resolve', 'The tests passed on this commit')['env']
        assert env['BRANCH'] == '${{ steps.resolve.outputs.branch }}'
        outputs = _workflow(_RELEASE)['jobs']['resolve']['outputs']
        assert outputs['branch'] == '${{ steps.resolve.outputs.branch }}'
        assert outputs['latest'] == '${{ steps.resolve.outputs.latest }}'


class TestCdRunsOnTheHotfixBranches:
    def test_cd_runs_on_main_and_the_hotfix_branches(self):
        # PyYAML reads the bare key `on` as True.
        triggers = _workflow(_CD)[True]
        assert set(triggers) == {'push'}, 'CD runs on pushes and nothing else'
        assert triggers['push']['branches'] == ['main', 'release/*.x']

    def test_cd_builds_publishes_and_deploys_nothing(self):
        """So a hotfix branch's run moves no image tag and no deployment."""
        cd = _workflow(_CD)
        assert cd['permissions'] == {'contents': 'read'}
        assert list(cd['jobs']) == ['test']
        assert cd['jobs']['test']['uses'] == './.github/workflows/ci.yml'
        assert 'environment' not in cd['jobs']['test']
        assert 'secrets' not in cd['jobs']['test']


class TestLatestMovesOnlyToTheNewestRelease:
    def _pushes(self) -> list[tuple[str, str]]:
        found = []
        for job_name, job in _workflow(_RELEASE)['jobs'].items():
            for step in job.get('steps') or []:
                run = step.get('run') or ''
                if 'docker build' in run or 'docker buildx build' in run:
                    found.append((job_name, run))
        return found

    def test_every_image_build_is_found(self):
        assert {job for job, _ in self._pushes()} == {'build-backend', 'build-portal', 'build-decisions'}

    @pytest.mark.parametrize('job', ['build-backend', 'build-portal', 'build-decisions'])
    def test_latest_is_tagged_only_when_resolve_says(self, job):
        (run,) = [run for name, run in self._pushes() if name == job]
        lines = run.splitlines()
        latest = [i for i, line in enumerate(lines) if ':latest' in line]
        assert latest, f'{job} no longer tags :latest at all'
        for i in latest:
            assert lines[i].strip() == 'TAGS+=(-t "${IMAGE}:latest")', (
                f'{job} tags :latest outside the conditional: {lines[i].strip()}'
            )
            assert lines[i - 1].strip() == 'if [ "${{ needs.resolve.outputs.latest }}" = true ]; then', (
                f'{job} tags :latest without asking resolve whether this is the newest release'
            )
