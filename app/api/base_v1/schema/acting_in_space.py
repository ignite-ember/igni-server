"""What the audit trail records of a request igni in a person's further space made (§17.7).

Its own module, not `audit_detail`'s: `app.security.producer` adds it, and
`audit_detail` reaches back to `app.security.producer` through its imports.
"""

from pydantic import BaseModel


class ActingInSpaceAudit(BaseModel):
    """A request made by igni in a person's further space, with the session its VM bought (§17.7)."""

    space_id: str
