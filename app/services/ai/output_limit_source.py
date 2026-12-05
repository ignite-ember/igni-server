"""Where a model's longest reply came from."""

from enum import StrEnum


class OutputLimitSource(StrEnum):
    """Who decided a model's maximum output: an admin on the model, the connection, or the server's own listing."""

    #: Set on the model itself.
    SET = 'set'
    #: The connection's default.
    CONNECTION = 'connection'
    #: What the server's model listing reported.
    DETECTED = 'detected'
