"""The spaces an organisation's people made for themselves: read them, erase one (`docs/service-identity.md` §17.8).

The organisation is in the path: an org admin in theirs, the super admin
in any. Erasing one is audited with whose it was. A refusal is
`{"error": "<token>", "detail": "<sentence>"}`, as a person's own.
"""

from typing import Any

from fastapi import APIRouter, Depends, Request, Response, status

from app.api.base_v1.schema.audit_detail import SpaceErasedAudit
from app.api.base_v1.schema.person_spaces import OrganisationSpaces
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.cloud.organisation_spaces import PeoplesSpaces
from app.services.cloud.person_space_errors import PersonSpaceRefused
from app.services.cloud.person_space_refusals import PersonSpaceRefusals

router = APIRouter()

_REFUSED: dict[int | str, dict[str, Any]] = {
    404: {'description': '`{"error": "space_not_found"}`: nobody here has a space by that id'},
    409: {'description': '`{"error": "default_space_kept"}`: a person\'s default space goes only with them'},
}


@router.get('/orgs/{org_id}/spaces', response_model=OrganisationSpaces)
async def people_spaces(authority: OrgAuthority = Depends(require_org_authority)) -> OrganisationSpaces:
    """Every further space of the organisation's people, with its owner, its profile and its last use."""
    return await PeoplesSpaces().listed(authority.org_id)


@router.delete('/orgs/{org_id}/spaces/{space_id}', status_code=status.HTTP_204_NO_CONTENT, responses=_REFUSED)
async def erase_space(
    request: Request, space_id: str, authority: OrgAuthority = Depends(require_org_authority)
) -> Response:
    """Erase a person's further space: its VM, volume and keys go, or wait for a legal hold on them. Audited."""
    RequestAudit.of(request).set_target(target_type='space', target_id=space_id)
    try:
        gone = await PeoplesSpaces().erase(authority.org_id, space_id)
    except PersonSpaceRefused as exc:
        return PersonSpaceRefusals.response(exc)
    RequestAudit.of(request).add_detail(
        SpaceErasedAudit(person=gone.owner.id, space_name=gone.name, profile_id=gone.profile.id)
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
