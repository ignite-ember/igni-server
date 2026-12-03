"""Run one slice of the suite, split by test file, for CI's parallel Tests shards.

`pytest tests/ -p tests.ci_shard --shard 2 --shards 6` keeps the tests of the
files assigned to shard 2 and deselects the rest. Every shard collects the
whole suite and assigns files the same way, so the shards partition it: each
test file, and so each test, runs on exactly one shard. `--shard-report`
writes what the shard collected, what it kept and how long each file took;
`python tests/ci_shard.py verify <dir> <out>` checks a set of those reports covers
the collection exactly once and writes the per-file durations the balancing
reads (`tests/ci_shard_durations.json`).
"""

from __future__ import annotations

from collections import defaultdict
import json
import pathlib
import sys

_DURATIONS = pathlib.Path(__file__).resolve().parent / 'ci_shard_durations.json'
#: This shard's selection and timings, once collection has assigned the files.
_RECORD: dict = {}


def pytest_addoption(parser) -> None:
    """The shard options."""
    group = parser.getgroup('ci-shard', 'parallel CI shards')
    group.addoption('--shard', type=int, default=None, help='1-based index of the shard to run')
    group.addoption('--shards', type=int, default=None, help='how many shards the suite is split into')
    group.addoption('--shard-report', default=None, help='write this shard\'s selection and timings here')


def _file_of(nodeid: str) -> str:
    """The test file a node id belongs to."""
    return nodeid.split('::', 1)[0]


def _recorded_durations() -> dict[str, float]:
    """Seconds per test file from the last recorded run, empty when none."""
    try:
        return {str(k): float(v) for k, v in json.loads(_DURATIONS.read_text()).items()}
    except (OSError, ValueError):
        return {}


def assign(counts: dict[str, int], shards: int, durations: dict[str, float]) -> dict[str, int]:
    """Map each file to a 1-based shard, longest first onto the least loaded shard.

    A file without a recorded duration is weighted by its test count at the
    recorded seconds-per-test. Deterministic: ties break on the file name and
    the lowest shard index.
    """
    known = [f for f in counts if f in durations and counts[f]]
    per_test = sum(durations[f] for f in known) / sum(counts[f] for f in known) if known else 1.0
    weight = {f: durations.get(f, counts[f] * per_test) for f in counts}
    loads = [0.0] * shards
    owner: dict[str, int] = {}
    for f in sorted(counts, key=lambda name: (-weight[name], name)):
        index = min(range(shards), key=lambda i: (loads[i], i))
        loads[index] += weight[f]
        owner[f] = index + 1
    return owner


def pytest_configure(config) -> None:
    """Refuse a half-given or out-of-range shard."""
    shard, shards = config.getoption('--shard'), config.getoption('--shards')
    if (shard is None) != (shards is None):
        raise ValueError('--shard and --shards go together')
    if shards is not None and not 1 <= shard <= shards:
        raise ValueError(f'--shard {shard} is outside 1..{shards}')


def pytest_collection_modifyitems(config, items) -> None:
    """Keep only the items of this shard's files."""
    shard, shards = config.getoption('--shard'), config.getoption('--shards')
    if shards is None:
        return
    counts: dict[str, int] = defaultdict(int)
    for item in items:
        counts[_file_of(item.nodeid)] += 1
    owner = assign(dict(counts), shards, _recorded_durations())
    kept = [item for item in items if owner[_file_of(item.nodeid)] == shard]
    dropped = [item for item in items if owner[_file_of(item.nodeid)] != shard]
    _RECORD.update(
        shard=shard,
        shards=shards,
        collected=[item.nodeid for item in items],
        selected=[item.nodeid for item in kept],
        durations=defaultdict(float),
    )
    if dropped:
        config.hook.pytest_deselected(items=dropped)
    items[:] = kept


def pytest_runtest_logreport(report) -> None:
    """Add each phase's time to its file's total."""
    if _RECORD:
        _RECORD['durations'][_file_of(report.nodeid)] += report.duration


def pytest_sessionfinish(session) -> None:
    """Write the shard report when one was asked for."""
    path = session.config.getoption('--shard-report')
    if path and _RECORD:
        durations = {f: round(s, 3) for f, s in sorted(_RECORD['durations'].items())}
        pathlib.Path(path).write_text(json.dumps({**_RECORD, 'durations': durations}))


def _say(line: str) -> None:
    """One line of the verdict on stdout."""
    sys.stdout.write(line + '\n')


def verify(directory: pathlib.Path, out: pathlib.Path) -> int:
    """Check the reports in `directory` cover one collection exactly once; write their durations to `out`."""
    reports = [json.loads(p.read_text()) for p in sorted(directory.rglob('*.json'))]
    if not reports:
        _say(f'no shard reports under {directory}')
        return 1
    shards = {r['shards'] for r in reports}
    collected = {tuple(r['collected']) for r in reports}
    problems = []
    if len(shards) != 1:
        problems.append(f'the reports disagree on the shard count: {sorted(shards)}')
    if len(collected) != 1:
        problems.append('the shards collected different suites')
    (total,) = shards if len(shards) == 1 else (0,)
    seen = sorted(r['shard'] for r in reports)
    if seen != list(range(1, total + 1)):
        problems.append(f'expected shards 1..{total}, got {seen}')
    full = list(reports[0]['collected'])
    selected = [nodeid for r in reports for nodeid in r['selected']]
    if len(full) != len(set(full)):
        problems.append('the collection repeats a node id')
    counts: dict[str, int] = defaultdict(int)
    for nodeid in selected:
        counts[nodeid] += 1
    duplicates = sorted(n for n, c in counts.items() if c > 1)
    if duplicates:
        problems.append(f'{len(duplicates)} tests ran on more than one shard, e.g. {duplicates[:3]}')
    missing = sorted(set(full) - set(selected))
    if missing:
        problems.append(f'{len(missing)} tests ran on no shard, e.g. {missing[:3]}')
    extra = sorted(set(selected) - set(full))
    if extra:
        problems.append(f'{len(extra)} tests ran that were not collected, e.g. {extra[:3]}')
    durations: dict[str, float] = {}
    for r in sorted(reports, key=lambda r: r['shard']):
        seconds = sum(r['durations'].values())
        files = len({_file_of(n) for n in r['selected']})
        _say(f"shard {r['shard']}/{r['shards']}: {len(r['selected'])} tests in {files} files, {seconds:.0f}s in tests")
        durations.update(r['durations'])
    _say(f'collected {len(full)}, ran {len(selected)}, distinct {len(set(selected))}')
    out.write_text(json.dumps(dict(sorted(durations.items())), indent=1) + '\n')
    for problem in problems:
        _say(f'::error::{problem}')
    return 1 if problems else 0


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] != 'verify':
        sys.exit('usage: python tests/ci_shard.py verify <directory of shard reports> <durations out>')
    sys.exit(verify(pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])))
