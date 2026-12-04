"""An agent file's front matter, held to what igni-core refuses when it loads one.

igni-core's ``AgentMarkdownFile.parse`` refuses an agent file with no front
matter, front matter that is not YAML or not a mapping, no ``name`` or no
``description``, and an ``mcp_servers`` its ``AgentDefinition`` cannot hold.
The main agent is read differently: only its body is kept, so its front
matter is never checked.
"""

from __future__ import annotations

import re

import yaml

# Core's own split, so a file reads the same on both sides.
_FRONTMATTER = re.compile(r'^---\s*\n(.*?)\n---\s*\n?(.*)', re.DOTALL)


class AgentFrontMatter:
    """Checks one agent file's front matter."""

    @staticmethod
    def problem(text: str) -> str | None:
        """Why igni-core would refuse to load `text` as an agent, or `None` when it loads it."""
        match = _FRONTMATTER.match(text)
        if match is None:
            return 'it has no front matter between --- lines'
        try:
            fields = yaml.safe_load(match.group(1)) or {}
        except yaml.YAMLError:
            return 'its front matter is not valid YAML'
        if not isinstance(fields, dict):
            return 'its front matter is not a set of key: value lines'
        for key in ('name', 'description'):
            if key not in fields:
                return f'its front matter has no {key}'
            if not isinstance(fields[key], str):
                return f'its {key} is not text'
        if not AgentFrontMatter._mcp_servers_readable(fields.get('mcp_servers')):
            return 'mcp_servers is neither a list of server names nor "none"'
        return None

    @staticmethod
    def _mcp_servers_readable(value: object) -> bool:
        """Whether core reads `value` as the agent's MCP servers: none given, "none", or a list of names."""
        if not value:
            return True
        if isinstance(value, str):
            return value.strip().lower() == 'none'
        return isinstance(value, list) and all(isinstance(name, str) for name in value)
