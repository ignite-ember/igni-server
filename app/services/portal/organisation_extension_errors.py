"""Why an organisation's decision about an extension is refused."""

from __future__ import annotations


class ExtensionNotAvailable(LookupError):
    """No service approved for the server goes by this id."""

    def __init__(self) -> None:
        super().__init__('No extension approved for this server goes by this id')
