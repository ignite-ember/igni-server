"""The fixed values of a provider check: timeouts, page sizes, the probe request, and AWS's error names."""

from __future__ import annotations

#: Seconds a listing may take; a cloud's control plane answers slower than a node's ``/models``.
LISTING_TIMEOUT_SECONDS = 10.0

#: Seconds a health check's brief listing may take, so a page render does not hang on it.
BRIEF_LISTING_TIMEOUT_SECONDS = 5.0

#: Seconds a one-token model test may take: a model that is cold or queued answers slowly.
MODEL_TEST_TIMEOUT_SECONDS = 30.0

#: Anthropic's `limit` per page (its maximum), and Bedrock's `maxResults` (its maximum).
LISTING_PAGE_SIZE = 1000

#: Pages followed before a listing stops: 10,000 models is far past any provider's catalogue.
MAX_LISTING_PAGES = 10

#: What a model test asks: one word, answered in one token.
PROBE_PROMPT = 'Hi'

#: The output a model test asks for.
PROBE_MAX_TOKENS = 1

#: The provider Bedrock names Claude's models under, and the only one its Anthropic-wire invoke serves.
BEDROCK_PROVIDER = 'Anthropic'

#: The part of a foundation model's ARN that marks a Claude model.
BEDROCK_CLAUDE_ARN = ':foundation-model/anthropic.'

#: AWS errors that mean the keys themselves are wrong, rather than not permitted.
AWS_BAD_CREDENTIALS = frozenset(
    {
        'UnrecognizedClientException',
        'InvalidSignatureException',
        'IncompleteSignature',
        'IncompleteSignatureException',
        'ExpiredTokenException',
        'MissingAuthenticationToken',
        'MissingAuthenticationTokenException',
        'SignatureDoesNotMatch',
        'InvalidClientTokenId',
    }
)

#: AWS's error for a request the identity may not make.
AWS_ACCESS_DENIED = 'AccessDeniedException'
