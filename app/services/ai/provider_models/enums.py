"""The answers a provider check gives: how listing went, what became of the credentials, how a model test went."""

from __future__ import annotations

from enum import StrEnum


class ListingState(StrEnum):
    """Whether the provider said which models it offers."""

    #: It answered with its list, possibly empty.
    LISTED = 'listed'
    #: It cannot be asked: the kind offers no listing, or the address or the credentials may not list.
    NOT_LISTABLE = 'not_listable'
    #: It was asked and did not answer with a list: unreachable, credentials refused, or an error.
    FAILED = 'failed'


class CredentialCheck(StrEnum):
    """What is known of the credentials after the check."""

    #: The provider answered a request signed with them.
    ACCEPTED = 'accepted'
    #: The provider refused them, or the cloud gave the server none.
    REFUSED = 'refused'
    #: The server obtained a token with them; the provider was not asked.
    OBTAINED = 'obtained'
    #: Nothing was asked that would say: no credentials, or a static key with nothing to list.
    NOT_CHECKED = 'not_checked'


class ModelTestOutcome(StrEnum):
    """How a one-token request to one model went."""

    #: The model answered.
    OK = 'ok'
    #: The provider does not know the model by that id.
    NOT_FOUND = 'not_found'
    #: The credentials work but may not call this model.
    NO_ACCESS = 'no_access'
    #: The provider refused the credentials, or the cloud gave the server none.
    BAD_CREDENTIALS = 'bad_credentials'
    #: Nothing answered at the address.
    UNREACHABLE = 'unreachable'
    #: Any other refusal; the provider's message says why.
    OTHER = 'other'
