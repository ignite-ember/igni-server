"""Just enough CBOR (RFC 8949) to read an App Attest attestation object: definite lengths, no tags, no floats."""

from __future__ import annotations

from typing import TypeAlias

CborValue: TypeAlias = int | bytes | str | bool | None | list['CborValue'] | dict['CborValue', 'CborValue']

#: An attestation object is a map of three, nested twice; anything deeper is not one.
_MAX_DEPTH = 8


class CborError(ValueError):
    """Not CBOR this reader takes."""


class Cbor:
    def __init__(self, data: bytes) -> None:
        self._data = data
        self._at = 0

    @classmethod
    def decode(cls, data: bytes) -> CborValue:
        reader = cls(data)
        value = reader._item(0)
        if reader._at != len(data):
            raise CborError('bytes after the item')
        return value

    def _take(self, count: int) -> bytes:
        if count < 0 or self._at + count > len(self._data):
            raise CborError('truncated')
        chunk = self._data[self._at : self._at + count]
        self._at += count
        return chunk

    def _argument(self, info: int) -> int:
        if info < 24:
            return info
        if info in (24, 25, 26, 27):
            return int.from_bytes(self._take(1 << (info - 24)), 'big')
        raise CborError('indefinite or reserved length')

    def _item(self, depth: int) -> CborValue:
        if depth > _MAX_DEPTH:
            raise CborError('nested too deep')
        initial = self._take(1)[0]
        major, info = initial >> 5, initial & 0x1F
        if major == 7:
            simple = {20: False, 21: True, 22: None}
            if info not in simple:
                raise CborError('a float or an unknown simple value')
            return simple[info]
        argument = self._argument(info)
        match major:
            case 0:
                return argument
            case 1:
                return -1 - argument
            case 2:
                return self._take(argument)
            case 3:
                return self._take(argument).decode('utf-8')
            case 4:
                return [self._item(depth + 1) for _ in range(argument)]
            case 5:
                pairs: dict[CborValue, CborValue] = {}
                for _ in range(argument):
                    name = self._item(depth + 1)
                    if isinstance(name, (list, dict)):
                        raise CborError('a map key that is a container')
                    pairs[name] = self._item(depth + 1)
                return pairs
        raise CborError('a tag')
