"""Why `/v1/decisions` answered nothing, in the decisions service's own shape."""

from typing import Literal

from pydantic import BaseModel


class DecisionsFailure(BaseModel):
    """The decisions service's refusal body, which igni reads as the reason."""

    error: Literal['unavailable', 'unauthorized']
    detail: str
