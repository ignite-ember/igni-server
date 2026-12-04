"""Whether a request's content carries an image, in either API's shape."""

from __future__ import annotations

from typing import Any

#: An image part's `type`: OpenAI chat's `image_url`, its Responses' `input_image`, Anthropic's `image`.
_IMAGE_TYPES = frozenset({'image_url', 'input_image', 'image'})


def holds_an_image(content: Any) -> bool:
    """Whether *content*, or any part nested in it (a tool result's, say), is an image part."""
    pending = [content]
    while pending:
        item = pending.pop()
        if isinstance(item, dict):
            if item.get('type') in _IMAGE_TYPES:
                return True
            pending.extend(value for value in item.values() if isinstance(value, (dict, list)))
        elif isinstance(item, list):
            pending.extend(part for part in item if isinstance(part, (dict, list)))
    return False
