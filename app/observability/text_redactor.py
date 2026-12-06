"""Takes secrets, people's addresses and full URLs out of free text before it is exported."""

from __future__ import annotations

import re
from typing import ClassVar


class TextRedactor:
    """Credentials, email addresses and sign-in codes become ``[redacted]``; a URL keeps scheme, host and port."""

    MARK: ClassVar[str] = '[redacted]'
    #: Longer text is cut here, so a log line cannot carry a whole file.
    MAX_CHARS: ClassVar[int] = 8192
    #: Redacted past the cut, so a credential across it is still recognised whole.
    MARGIN: ClassVar[int] = 512

    _URL: ClassVar[re.Pattern[str]] = re.compile(
        r'\b(?P<scheme>[a-zA-Z][a-zA-Z0-9+.-]{1,15})://(?:[^\s/?#@]*@)?(?P<host>\[[0-9a-fA-F:.]+\]|[^\s/?#:@\'"<>]+)'
        r'(?P<port>:\d{1,5})?(?P<rest>[/?#][^\s\'"<>]*)?'
    )
    _SCHEME_AUTH: ClassVar[re.Pattern[str]] = re.compile(r'(?i)\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}')
    _JWT: ClassVar[re.Pattern[str]] = re.compile(r'\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*')
    _KEYS: ClassVar[re.Pattern[str]] = re.compile(
        r'\b(?:sk-[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}'
        r'|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{20,})'
    )
    _ASSIGNED: ClassVar[re.Pattern[str]] = re.compile(
        r'(?i)(?P<key>["\']?[\w.-]{0,40}(?:password|passwd|secret|token|api[_-]?key|apikey|authorization|credentials?'
        r'|private[_-]?key|access[_-]?key|cookie)["\']?\s*[:=]\s*)(?!\[redacted\])(?P<value>"[^"]*"|\'[^\']*\'|[^\s,;&}\]]+)'
    )

    _EMAIL: ClassVar[re.Pattern[str]] = re.compile(
        r'[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}'
    )
    #: A sign-in code written to the log (``LOG_SIGN_IN_CODES``): "… code for <address> is 123456".
    _CODE: ClassVar[re.Pattern[str]] = re.compile(r'(?i)(?P<lead>\bcode for \S{1,300} is )[A-Za-z0-9]{4,32}\b')

    @classmethod
    def redact(cls, text: str) -> str:
        """``text`` with every credential and URL detail it carries taken out, and cut to :attr:`MAX_CHARS`."""
        cut = len(text) > cls.MAX_CHARS
        text = text[: cls.MAX_CHARS + cls.MARGIN]
        text = cls._URL.sub(cls._bare_url, text)
        text = cls._SCHEME_AUTH.sub(lambda m: f'{m.group(1)} {cls.MARK}', text)
        text = cls._JWT.sub(cls.MARK, text)
        text = cls._KEYS.sub(cls.MARK, text)
        text = cls._ASSIGNED.sub(lambda m: f'{m.group("key")}{cls.MARK}', text)
        text = cls._EMAIL.sub(cls.MARK, text)
        text = cls._CODE.sub(lambda m: f'{m.group("lead")}{cls.MARK}', text)
        return f'{text[: cls.MAX_CHARS]}… [cut at {cls.MAX_CHARS} characters]' if cut else text

    @staticmethod
    def _bare_url(match: re.Match[str]) -> str:
        return f'{match.group("scheme")}://{match.group("host")}{match.group("port") or ""}'
