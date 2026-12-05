"""`make refresh-agent-tools` writes igni's tool names into `KNOWN_TOOLS`, and nothing else."""

import pytest

from app.services.portal.agent_tools import KNOWN_TOOLS
from tools.write_agent_tools import rewritten, TARGET


def test_the_current_list_writes_back_unchanged():
    source = TARGET.read_text()
    assert rewritten(source, sorted(KNOWN_TOOLS)) == source


def test_a_new_tool_is_added_in_order_and_the_rest_of_the_module_is_untouched():
    source = TARGET.read_text()
    updated = rewritten(source, [*KNOWN_TOOLS, 'Glob'])
    assert "        'Glob'," in updated
    assert updated.replace("        'Glob',\n", '') == source


def test_an_empty_list_is_refused():
    with pytest.raises(SystemExit):
        rewritten(TARGET.read_text(), [])
