"""CI splits the suite into shards by file; each test must run on exactly one."""

import json
import pathlib

import yaml

from tests.ci_shard import assign, verify

_ROOT = pathlib.Path(__file__).resolve().parent.parent
_CI = _ROOT / '.github/workflows/ci.yml'


def _report(path: pathlib.Path, shard: int, shards: int, collected: list[str], selected: list[str]) -> None:
    path.write_text(
        json.dumps({'shard': shard, 'shards': shards, 'collected': collected, 'selected': selected, 'durations': {}})
    )


class TestTheAssignment:
    def test_every_file_lands_on_exactly_one_shard_in_range(self):
        counts = {f'tests/test_{i}.py': i % 7 + 1 for i in range(40)}

        owner = assign(counts, 6, {})

        assert set(owner) == set(counts)
        assert set(owner.values()) == set(range(1, 7))

    def test_the_same_input_gives_the_same_assignment(self):
        counts = {f'tests/test_{i}.py': 3 for i in range(30)}

        assert assign(counts, 4, {}) == assign(dict(reversed(list(counts.items()))), 4, {})

    def test_recorded_durations_outweigh_test_counts(self):
        counts = {'tests/test_slow.py': 1, 'tests/test_a.py': 50, 'tests/test_b.py': 50}
        durations = {'tests/test_slow.py': 100.0, 'tests/test_a.py': 1.0, 'tests/test_b.py': 1.0}

        owner = assign(counts, 2, durations)

        assert owner['tests/test_a.py'] == owner['tests/test_b.py'] != owner['tests/test_slow.py']

    def test_an_unrecorded_file_is_weighted_by_its_count(self):
        counts = {'tests/test_new.py': 100, 'tests/test_a.py': 10, 'tests/test_b.py': 10}
        durations = {'tests/test_a.py': 10.0, 'tests/test_b.py': 10.0}

        owner = assign(counts, 2, durations)

        assert owner['tests/test_a.py'] == owner['tests/test_b.py'] != owner['tests/test_new.py']


class TestTheVerdict:
    _ALL = ['tests/test_a.py::t1', 'tests/test_a.py::t2', 'tests/test_b.py::t1']

    def test_a_partition_passes(self, tmp_path):
        _report(tmp_path / '1.json', 1, 2, self._ALL, self._ALL[:2])
        _report(tmp_path / '2.json', 2, 2, self._ALL, self._ALL[2:])

        assert verify(tmp_path, tmp_path.parent / 'durations.out') == 0

    def test_a_missing_shard_fails(self, tmp_path):
        _report(tmp_path / '1.json', 1, 2, self._ALL, self._ALL[:2])

        assert verify(tmp_path, tmp_path.parent / 'durations.out') == 1

    def test_a_test_run_twice_fails(self, tmp_path):
        _report(tmp_path / '1.json', 1, 2, self._ALL, self._ALL[:2])
        _report(tmp_path / '2.json', 2, 2, self._ALL, self._ALL[1:])

        assert verify(tmp_path, tmp_path.parent / 'durations.out') == 1

    def test_shards_that_collected_different_suites_fail(self, tmp_path):
        _report(tmp_path / '1.json', 1, 2, self._ALL, self._ALL[:2])
        _report(tmp_path / '2.json', 2, 2, self._ALL[2:], self._ALL[2:])

        assert verify(tmp_path, tmp_path.parent / 'durations.out') == 1


class TestTheWorkflow:
    def test_the_tests_check_waits_for_every_shard_and_runs_when_one_fails(self):
        jobs = yaml.safe_load(_CI.read_text())['jobs']

        assert jobs['test']['name'] == 'Tests'
        assert jobs['test']['if'] == 'always()'
        assert set(jobs['test']['needs']) == {'test-shard', 'test-checks'}
        assert jobs['test-shard']['strategy']['fail-fast'] is False

    def test_the_shards_are_run_through_the_plugin(self):
        steps = yaml.safe_load(_CI.read_text())['jobs']['test-shard']['steps']
        (pytest_step,) = [s for s in steps if s.get('name') == 'Pytest']

        assert '-p tests.ci_shard' in pytest_step['run']
        assert '--shards "${{ strategy.job-total }}"' in pytest_step['run']
