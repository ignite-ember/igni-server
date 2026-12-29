"""Just enough DER to read Android's key description and App Attest's nonce: elements, not schemas.

cryptography hands an extension it does not know over as bytes; these two
are read here, by tag, with every length checked against what is left.
"""

from __future__ import annotations

UNIVERSAL = 0
CONTEXT = 2

BOOLEAN = 1
INTEGER = 2
OCTET_STRING = 4
NULL = 5
ENUMERATED = 10
SEQUENCE = 16
SET = 17

#: Tag numbers past this are not in any structure read here.
_MAX_TAG = 1 << 24


class DerError(ValueError):
    """Not DER, or not the element expected."""


class Der:
    """One DER element: its class, whether it is constructed, its tag number and its content."""

    __slots__ = ('tag_class', 'constructed', 'number', 'content')

    def __init__(self, tag_class: int, constructed: bool, number: int, content: bytes) -> None:
        self.tag_class = tag_class
        self.constructed = constructed
        self.number = number
        self.content = content

    @classmethod
    def parse(cls, data: bytes) -> Der:
        """The one element `data` holds, with nothing after it."""
        elements = cls.sequence_of(data)
        if len(elements) != 1:
            raise DerError('expected exactly one element')
        return elements[0]

    @classmethod
    def sequence_of(cls, data: bytes) -> list[Der]:
        """Every element in `data`, in order."""
        elements: list[Der] = []
        at = 0
        while at < len(data):
            element, at = cls._one(data, at)
            elements.append(element)
        return elements

    @classmethod
    def _one(cls, data: bytes, at: int) -> tuple[Der, int]:
        first = cls._byte(data, at)
        at += 1
        number = first & 0x1F
        if number == 0x1F:
            number = 0
            while True:
                octet = cls._byte(data, at)
                at += 1
                number = (number << 7) | (octet & 0x7F)
                if number > _MAX_TAG:
                    raise DerError('tag number too large')
                if not octet & 0x80:
                    break
        length = cls._byte(data, at)
        at += 1
        if length & 0x80:
            count = length & 0x7F
            if count == 0 or count > 4 or at + count > len(data):
                raise DerError('bad length')
            length = int.from_bytes(data[at : at + count], 'big')
            at += count
        end = at + length
        if end > len(data):
            raise DerError('element runs past its parent')
        return cls(first >> 6, bool(first & 0x20), number, data[at:end]), end

    @staticmethod
    def _byte(data: bytes, at: int) -> int:
        if at >= len(data):
            raise DerError('truncated')
        return data[at]

    def is_(self, number: int, *, tag_class: int = UNIVERSAL) -> bool:
        return self.tag_class == tag_class and self.number == number

    def children(self) -> list[Der]:
        if not self.constructed:
            raise DerError('expected a constructed element')
        return self.sequence_of(self.content)

    def explicit(self) -> Der:
        """The one element inside an EXPLICIT context tag."""
        if self.tag_class != CONTEXT or not self.constructed:
            raise DerError('expected an explicit tag')
        return self.parse(self.content)

    def integer(self) -> int:
        if not (self.is_(INTEGER) or self.is_(ENUMERATED)) or not self.content:
            raise DerError('expected an integer')
        return int.from_bytes(self.content, 'big', signed=True)

    def boolean(self) -> bool:
        if not self.is_(BOOLEAN) or len(self.content) != 1:
            raise DerError('expected a boolean')
        return self.content != b'\x00'

    def octets(self) -> bytes:
        if not self.is_(OCTET_STRING):
            raise DerError('expected an octet string')
        return self.content
