"""The answer when a person's request about their own spaces is refused.

`{"error": "<token>", "detail": "<sentence>"}`: the token at the top of the
body, where the app reads it, as `EventsOwnerRefusals` does; 404 for a
space that is not theirs, 409 for the rest.
"""

from __future__ import annotations

from fastapi.responses import JSONResponse

from app.services.cloud.person_space_errors import PersonSpaceRefused


class PersonSpaceRefusals:
    @staticmethod
    def response(exc: PersonSpaceRefused) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={'error': exc.error, 'detail': str(exc)})
