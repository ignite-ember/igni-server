"""Why a function package is refused or not found. `FunctionRefusals` decides what HTTP makes of each."""

from __future__ import annotations


class FunctionRefused(Exception):
    """The operation cannot go ahead; the message is the caller's to read."""


class PackageRefused(FunctionRefused):
    """The package breaks a rule; the message says which, and where."""


class FunctionNotFound(FunctionRefused):
    def __init__(self) -> None:
        super().__init__('No such function')


class ServiceNotFound(FunctionRefused):
    def __init__(self) -> None:
        super().__init__('No such service')


class TooManyFunctions(FunctionRefused):
    def __init__(self, limit: int) -> None:
        super().__init__(f'A service keeps at most {limit} functions in an organisation: delete one it no longer uses')
