"""A person's agent, writing to a service as itself: what a person's igni asks for its asks (§9.3).

A person decides on what their agent asks. A service that never lets a
document's writer decide on it (DocChain) would refuse that if the agent
wrote as the person. So igni server gives the person's agent an identity
of its own, `agent-<user id>`, and a token for it shaped as an app's: the
service records the agent as the writer, and the person as whom it acts
for (DocChain's `X-DocChain-Acting-For`, which only an app may send).

The token says whose agent it is (`agent_of`). It is issued only from the
person's own session, under the same checks as theirs, and it stops with
the person: a revocation of the person revokes their agent too
(`app.services.cloud.revocations`).
"""

from __future__ import annotations

from app.db.sql.models.registered_client import APP
from app.services.auth.jwt_service import JWTService, TokenUse
from app.services.auth.token_claims import CustomClaims
from app.services.identity.people_in_organisations import PersonInOrganisation
from app.services.identity.token_requests import ACCESS_LIFETIME

#: The token request's `actor` asking for the person's agent's token instead of the person's.
AGENT = 'agent'


class AgentIdentity:
    """The one spelling of a person's agent: `agent-<user id>`, where an app's id would go."""

    PREFIX = 'agent-'

    @classmethod
    def of(cls, user_id: str) -> str:
        return f'{cls.PREFIX}{user_id}'

    @classmethod
    def owner(cls, agent_id: str) -> str | None:
        """Whose agent `agent_id` is, or None when it is not an agent's id."""
        return agent_id.removeprefix(cls.PREFIX) if agent_id.startswith(cls.PREFIX) else None


class AgentTokens:
    def __init__(self, tokens: JWTService | None = None) -> None:
        self._tokens = tokens or JWTService()

    def access(self, audience: str, person: PersonInOrganisation) -> str:
        """The person's agent's token for `audience`: an app's, for the agent, naming whose it is.

        Nothing of the person's beyond their id and display name: no email,
        role or group, so a service gives the agent nothing for being them.
        """
        return self._tokens.sign(
            subject=AgentIdentity.of(person.user_id),
            audience=audience,
            use=TokenUse.APP,
            lifetime=ACCESS_LIFETIME,
            claims=CustomClaims(
                org=person.org_id,
                kind=APP,
                name=f"{person.name or person.email}'s igni",
                agent_of=person.user_id,
            ),
        )
