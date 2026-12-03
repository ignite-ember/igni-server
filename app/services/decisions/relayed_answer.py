"""What the decisions service answered, to be passed back as it is."""

from pydantic import BaseModel


class RelayedAnswer(BaseModel):
    """One answer: its status, its JSON body and the wait it asks for."""

    status: int
    body: bytes
    retry_after: str | None = None
