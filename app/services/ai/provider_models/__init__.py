"""Asking a provider which models it offers, and proving one model answers, before or after a connection exists.

Each kind is asked the way its provider documents: an own server's
OpenAI-style ``GET /models``, Anthropic's ``GET /v1/models``, Bedrock's
``ListInferenceProfiles`` and ``ListFoundationModels``. Vertex AI and
Azure are not asked: they offer no listing of what a project or resource
may call, so their models are added by id and proven by a one-token test.
Nothing here keeps a model list of its own.

Deliberately empty of re-exports, for the reason `app/services/ai`'s own
package docstring gives. Import from the module that defines the thing.
"""
