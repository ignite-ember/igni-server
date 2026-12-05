"""Why a range of the cloud's usage history was refused."""


class UsageRangeInvalid(ValueError):
    """The range or step cannot be read as asked: too long, too fine for its age, or too many points."""
