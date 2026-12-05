"""Write the tool names read from stdin into `KNOWN_TOOLS` in app/services/portal/agent_tools.py."""

from pathlib import Path
import re
import sys

TARGET = Path(__file__).resolve().parent.parent / 'app' / 'services' / 'portal' / 'agent_tools.py'
BLOCK = re.compile(r'(KNOWN_TOOLS: frozenset\[str\] = frozenset\(\n    \{\n)(.*?)(\n    \}\n\))', re.DOTALL)


def rewritten(source: str, names: list[str]) -> str:
    """The module with `KNOWN_TOOLS` holding exactly `names`, sorted."""
    if not names:
        raise SystemExit('No tool names on stdin; refusing to empty KNOWN_TOOLS.')
    body = '\n'.join(f"        '{name}'," for name in sorted(set(names)))
    updated, count = BLOCK.subn(lambda m: m.group(1) + body + m.group(3), source)
    if count != 1:
        raise SystemExit(f'Expected one KNOWN_TOOLS block in {TARGET}, found {count}.')
    return updated


def main() -> None:
    """Read one name per line and rewrite the module in place."""
    names = [line.strip() for line in sys.stdin if line.strip()]
    TARGET.write_text(rewritten(TARGET.read_text(), names))
    print(f'KNOWN_TOOLS: {len(set(names))} tools written to {TARGET.relative_to(Path.cwd())}')


if __name__ == '__main__':
    main()
