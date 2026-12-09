"""What the add page and a connection's model list send to test: a draft and a model, or a model alone."""

from __future__ import annotations

from pydantic import BaseModel, Field

from app.api.base_v1.schema.connection_draft import ConnectionDraft

#: The longest model id taken: a Bedrock inference profile's ARN may be 2,048 characters.
_MAX_MODEL_ID = 2048


class DraftModelTest(ConnectionDraft):
    """A connection being added, and one model to try on it."""

    model: str = Field(
        min_length=1,
        max_length=_MAX_MODEL_ID,
        description="The provider's own id for the model (an Azure deployment's name, a Bedrock profile's id), sent "
        'as given',
    )


class ModelTest(BaseModel):
    """One model to try on a stored connection."""

    model: str = Field(
        min_length=1,
        max_length=_MAX_MODEL_ID,
        description="The model as igni names it: one the connection serves is sent by the provider's id its "
        "model_ids maps it to; any other name is taken as the provider's own id",
    )
