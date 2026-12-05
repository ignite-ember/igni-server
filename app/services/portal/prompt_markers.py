"""An agent file's section markers, held to the rules igni-core reads them by.

igni-core reads a prompt as flat sections (`<!-- section:name -->` …
`<!-- /section:name -->`): one never opens inside another, every one is
closed, and a closing marker closes the section that is open. A main
prompt that breaks them stops every session in its group, so a group's
agent files are checked when they are saved. `{{PERSISTING}}` is the
core's own block, made of sections, so it is expanded before the check:
placed inside a section, it opens one there.
"""

from __future__ import annotations

import re

_HEADER = re.compile(r'\A---[ \t]*\n.*?\n---[ \t]*\n?', re.S)
_MARKER = re.compile(r'<!-- (/?)(section|added):([a-z][a-z0-9_]*) -->')
#: What `{{PERSISTING}}` brings in, as far as its markers go.
_PERSISTING = '<!-- section:persisting -->\n<!-- /section:persisting -->'


class PromptMarkers:
    """Checks one agent file's markers."""

    @staticmethod
    def problem(text: str) -> str | None:
        """Why igni-core would refuse `text`, or `None` when it reads it."""
        header = _HEADER.match(text)
        body = text[header.end() :] if header else text
        body = body.replace('{{PERSISTING}}', _PERSISTING)
        open_: tuple[str, str] | None = None
        for match in _MARKER.finditer(body):
            closing, kind, name = match.group(1) == '/', match.group(2), match.group(3)
            if not closing:
                if open_ is not None:
                    return f'{kind}:{name} opens inside {open_[0]}:{open_[1]}'
                open_ = (kind, name)
            elif open_ != (kind, name):
                return f'/{kind}:{name} closes nothing that is open'
            else:
                open_ = None
        if open_ is not None:
            return f'{open_[0]}:{open_[1]} is never closed'
        return None
