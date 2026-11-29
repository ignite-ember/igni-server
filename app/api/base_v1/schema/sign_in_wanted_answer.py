"""What igni server did with a report that a person's scheduled runs wait for them."""

from __future__ import annotations

from pydantic import BaseModel


class SignInWantedAnswer(BaseModel):
    """Whether the person was told now; false when they had been already, or are signed in."""

    notified: bool
