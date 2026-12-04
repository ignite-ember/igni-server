"""An OpenAI-style `/models` body: the ids it lists and the limits each entry reports.

Only fields a server documents are read; a server that reports none of them
yields ids alone, never a guess:

* vLLM and SGLang: ``max_model_len``, a context length.
* OpenRouter: ``context_length``, and ``top_provider.max_completion_tokens``.
* Groq: ``context_window``, and ``max_completion_tokens``.
* Mistral, and LM Studio's ``/api/v0/models``: ``max_context_length``.
"""

from __future__ import annotations

from app.services.ai.detected_limits import DetectedLimits

#: Entry fields that hold a context length, first found wins.
CONTEXT_FIELDS = ('max_model_len', 'context_length', 'context_window', 'max_context_length')
#: Entry fields that hold a maximum output.
OUTPUT_FIELDS = ('max_completion_tokens',)
#: The nested object OpenRouter keeps its serving provider's limits in.
TOP_PROVIDER = 'top_provider'


class ModelListing:
    """One parsed `/models` body; anything unrecognised yields nothing rather than raising."""

    def __init__(self, payload: object) -> None:
        self._entries = self._entries_of(payload)

    @property
    def ids(self) -> list[str]:
        """Every listed id, in the server's order: on a LoRA node the base model, then each adapter."""
        return [str(entry['id']) for entry in self._entries]

    @property
    def limits(self) -> list[DetectedLimits]:
        """The limits of each entry that reports any."""
        found = [self._limits_of(entry) for entry in self._entries]
        return [limits for limits in found if limits.reports_anything]

    @staticmethod
    def _entries_of(payload: object) -> list[dict[str, object]]:
        """The ``data`` entries that carry an id."""
        if not isinstance(payload, dict):
            return []
        entries = payload.get('data')
        if not isinstance(entries, list):
            return []
        return [entry for entry in entries if isinstance(entry, dict) and entry.get('id')]

    def _limits_of(self, entry: dict[str, object]) -> DetectedLimits:
        """One entry's limits, from the fields its server documents."""
        top = entry.get(TOP_PROVIDER)
        provider = top if isinstance(top, dict) else {}
        output = self._first_count(provider, OUTPUT_FIELDS) or self._first_count(entry, OUTPUT_FIELDS)
        context = self._first_count(entry, CONTEXT_FIELDS) or self._first_count(provider, ('context_length',))
        return DetectedLimits(model=str(entry['id']), max_output_tokens=output, context_length=context)

    @staticmethod
    def _first_count(source: dict[str, object], fields: tuple[str, ...]) -> int | None:
        """The first of *fields* in *source* holding a positive whole number."""
        for name in fields:
            value = source.get(name)
            if isinstance(value, int) and not isinstance(value, bool) and value > 0:
                return value
        return None
