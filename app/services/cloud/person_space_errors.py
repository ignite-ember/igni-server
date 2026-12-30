"""Why a person's request about their own spaces is refused. `PersonSpaceRefusals` makes HTTP of each.

Each carries a stable `error` token a client reads, and a sentence for the
person (`detail`).
"""

from __future__ import annotations


class PersonSpaceRefused(Exception):
    """The request cannot go ahead; the message is the person's to read."""

    #: The stable token a client reads instead of the sentence.
    error: str
    status_code: int = 409


class SpaceLimitReached(PersonSpaceRefused):
    """One more space would pass the person's group's `max_spaces`."""

    error = 'space_limit'

    def __init__(self, max_spaces: int) -> None:
        if max_spaces == 1:
            super().__init__('Your group gives each person one space, your default one. Ask an admin for more.')
        else:
            super().__init__(
                f'Your group lets each person keep {max_spaces} spaces, your default one included, '
                'and you have that many. Delete one to make another.'
            )
        self.max_spaces = max_spaces


class ProfileNotOffered(PersonSpaceRefused):
    """The profile is not the group's own, nor one it lists."""

    error = 'profile_not_offered'

    def __init__(self) -> None:
        super().__init__('Your group does not offer that profile for a space.')


class DefaultSpaceKept(PersonSpaceRefused):
    """The default space is the person's VM; it goes only with them."""

    error = 'default_space_kept'

    def __init__(self) -> None:
        super().__init__('Your default space is the cloud machine you always have, so it cannot be deleted.')


class DefaultSpaceProfile(PersonSpaceRefused):
    """The default space runs on the group's own profile, and on no other."""

    error = 'default_space_profile'

    def __init__(self, profile_name: str) -> None:
        super().__init__(
            f"Your default space runs on your group's profile, {profile_name}. Make another space for another."
        )


class SpaceNameTaken(PersonSpaceRefused):
    """The person already has a space by that name, whatever its case."""

    error = 'space_name_taken'

    def __init__(self, name: str) -> None:
        super().__init__(f'You already have a space called {name}.')


class SpacesNotInCloud(PersonSpaceRefused):
    """The group runs igni only on its people's computers: no cloud machine to make."""

    error = 'group_local_only'

    def __init__(self) -> None:
        super().__init__('Your group runs igni only on your computer, so it has no cloud spaces.')


class PersonsDefaultSpaceKept(PersonSpaceRefused):
    """An admin asked to erase a person's default space: that is the person's own VM (§18.5)."""

    error = 'default_space_kept'

    def __init__(self) -> None:
        super().__init__("This is the person's default space, their own cloud machine. It goes when they are removed.")


class NobodysSpace(PersonSpaceRefused):
    """No person of the organisation has a space by that id — an app's among them."""

    error = 'space_not_found'
    status_code = 404

    def __init__(self) -> None:
        super().__init__('Nobody in this organisation has a space by that id.')


class SpaceNotFound(PersonSpaceRefused):
    """No space of the person's by that id — somebody else's among them."""

    error = 'space_not_found'
    status_code = 404

    def __init__(self) -> None:
        super().__init__('You have no space by that id.')
