"""What a listening connection is woken with: which event to send, and the cursor it carries."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

#: `waiting`: there is something newer in the list. `policy`: the person's group or its mode changed.
StreamEvent = Literal['waiting', 'policy']


class StreamWake(BaseModel):
    """One wake-up for one connection."""

    event: StreamEvent = 'waiting'
    cursor: str = ''
