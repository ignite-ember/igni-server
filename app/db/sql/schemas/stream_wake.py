"""What a listening connection is woken with: which event to send, and the cursor it carries."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

#: `waiting`: there is something newer in the list. `policy`: the person's group or its mode changed. `approval`:
#: something newer in the list, and it is an ask waiting for the person to decide on it.
StreamEvent = Literal['waiting', 'policy', 'approval']


class StreamWake(BaseModel):
    """One wake-up for one connection."""

    event: StreamEvent = 'waiting'
    cursor: str = ''
