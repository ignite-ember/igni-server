"""A route whose request holds a secret: what is wrong with it is said without repeating it."""

from __future__ import annotations

from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute


class SecretRoute(APIRoute):
    """FastAPI's 422 quotes the input it refused, the whole body when a field is missing. These leave it out."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def quiet(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise RequestValidationError(
                    [{key: said for key, said in error.items() if key != 'input'} for error in exc.errors()]
                ) from None

        return quiet
