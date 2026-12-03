"""The operator page on cloud workspaces names every reason the server gives, so the two cannot drift."""

from __future__ import annotations

import pathlib
import typing

from app.api.base_v1.schema.cloud_discovery import CloudUnavailableReason

_PAGE = pathlib.Path(__file__).resolve().parent.parent / 'docs/site-src/cloud-workspaces.md'


def test_it_names_the_gateway_setting() -> None:
    assert '`FLEET_GATEWAY_URL`' in _PAGE.read_text(encoding='utf-8')


def test_it_names_every_unavailable_reason() -> None:
    page = _PAGE.read_text(encoding='utf-8')
    reasons = typing.get_args(CloudUnavailableReason)

    assert reasons, 'CloudUnavailableReason has no values: the parse is wrong'
    missing = [reason for reason in reasons if f'`{reason}`' not in page]
    assert not missing, f'docs/site-src/cloud-workspaces.md does not name {missing}'
