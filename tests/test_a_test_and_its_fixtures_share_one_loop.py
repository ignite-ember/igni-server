"""A `pytest.mark.anyio` test runs its body in the loop its fixtures ran in (`addopts` in pyproject.toml)."""

import asyncio

import pytest
from sqlalchemy import text

pytestmark = pytest.mark.anyio


@pytest.fixture
async def fixture_loop() -> asyncio.AbstractEventLoop:
    """The loop this test's async fixtures run in."""
    return asyncio.get_running_loop()


async def test_the_body_runs_in_the_fixtures_loop(fixture_loop):
    assert asyncio.get_running_loop() is fixture_loop


async def test_a_read_left_open_on_db_is_closed_cleanly(db):
    assert (await db.execute(text('SELECT 1'))).scalar_one() == 1
    assert db.in_transaction()
