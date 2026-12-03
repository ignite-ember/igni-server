"""The longest reply each model family can write, for a connection that names no maximum of its own.

The same table and matching as igni-core's ``core/config/output_limits``: the
longest matching prefix wins, after a routing prefix (``us.anthropic.``,
``openai/``) is dropped. A family not listed has no default.
"""

from __future__ import annotations

from types import MappingProxyType

#: Model id prefix → the family's maximum output tokens (Anthropic's and OpenAI's model docs).
FAMILY_MAX_OUTPUT_TOKENS: MappingProxyType[str, int] = MappingProxyType(
    {
        'claude-fable-': 128_000,
        'claude-mythos-': 128_000,
        'claude-opus-5': 128_000,
        'claude-opus-4-6': 128_000,
        'claude-opus-4-7': 128_000,
        'claude-opus-4-8': 128_000,
        'claude-sonnet-5': 128_000,
        'claude-sonnet-4-6': 128_000,
        'claude-opus-4-0': 32_000,
        'claude-opus-4-1': 32_000,
        'claude-opus-4-2025': 32_000,
        'claude-3-haiku': 4_096,
        'claude-3': 8_192,
        'claude-': 64_000,
        'gpt-5': 128_000,
    }
)

#: Where a family name starts inside a routed id such as ``us.anthropic.claude-...`` or ``openai/gpt-5``.
FAMILY_ANCHORS = ('claude-', 'gpt-5')


def family_max_output_tokens(model: str) -> int | None:
    """The default maximum output of *model*'s family, or None when its family has none."""
    name = model.lower()
    for anchor in FAMILY_ANCHORS:
        start = name.find(anchor)
        if start > 0 and name[start - 1] in './':
            name = name[start:]
            break
    matches = [prefix for prefix in FAMILY_MAX_OUTPUT_TOKENS if name.startswith(prefix)]
    return FAMILY_MAX_OUTPUT_TOKENS[max(matches, key=len)] if matches else None
