"""Why a module's count was refused."""


class WrongReporter(ValueError):
    """The client is not the kind that reports for this module."""
