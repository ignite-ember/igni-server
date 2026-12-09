"""Vertex AI and Azure: no listing of what a project or resource may call, so only the credentials are tried.

Vertex's Model Garden listing (``publishers.models.list``) is v1beta1
only, is the publisher's whole catalogue rather than what the project has
enabled, and reports no limits. An Azure resource's deployments are listed
by the management API, which is not built here. Both kinds take each model
by its id, proven by a one-token test.
"""

from __future__ import annotations

from app.services.ai.backend import InferenceBackend
from app.services.ai.provider_models.enums import CredentialCheck, ListingState
from app.services.ai.provider_models.model_lister import ModelLister
from app.services.ai.provider_models.schemas import ConnectionCheck
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.tokens import CredentialUnavailable

#: Why each such kind is not listed, for the person reading the result.
_VERTEX = "Vertex AI does not list the models a project may call: add each model by its id and test it"
_AZURE = "An Azure resource's deployments are not listed here: add each deployment by its name and test it"


class UnlistedModelLister(ModelLister):
    """Gets a token when the method signs with one, so a wrong identity shows before any model is tried."""

    async def ask(self, backend: InferenceBackend, *, brief: bool = False) -> ConnectionCheck:
        reason = _VERTEX if backend.kind.is_vertex else _AZURE
        auth = backend.auth or AuthMethod.NONE
        if not auth.is_token:
            return ConnectionCheck(
                listing=ListingState.NOT_LISTABLE, credentials=CredentialCheck.NOT_CHECKED, detail=reason
            )
        try:
            await self._credentials.obtain(backend.signer)
        except CredentialUnavailable:
            return ConnectionCheck(
                listing=ListingState.NOT_LISTABLE,
                credentials=CredentialCheck.REFUSED,
                detail=f'Could not get credentials with {auth.label}',
            )
        return ConnectionCheck(listing=ListingState.NOT_LISTABLE, credentials=CredentialCheck.OBTAINED, detail=reason)
