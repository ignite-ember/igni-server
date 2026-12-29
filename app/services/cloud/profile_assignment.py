"""Which VM profile a producer was given, and through what."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class ProfileAssignment:
    """The profile an admin assigned; `profile_id` None means the organisation's default."""

    profile_id: str | None
    #: What the profile is assigned to: the group the producer is in, the
    #: app itself, or — a person's further space — the space its person
    #: picked it for (§17.6).
    to: Literal['group', 'app', 'space']
