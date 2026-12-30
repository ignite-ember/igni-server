"""`/v1/me/spaces` and `/v1/me/vm-profiles`: a person's own cloud machines (`docs/service-identity.md` §17.6).

The person's own session only, as `/v1/me/cloud`: an app, a space or a
VM is refused. Making, renaming and deleting are audited. A refusal is
`{"error": "<token>", "detail": "<sentence>"}`, 409 (404 for a space that
is not theirs), so the app can show the sentence and act on the token.
"""

from typing import Any

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import JSONResponse

from app.api.base_v1.schema.audit_detail import Change, SpaceChangedAudit, SpaceDeletedAudit, SpaceMadeAudit
from app.api.base_v1.schema.person_spaces import MyVmProfiles, NewSpace, PersonSpace, SpaceChange
from app.middlewares.request_audit import RequestAudit
from app.security.producer import ProducerCaller, require_desktop_person
from app.services.cloud.person_space_errors import PersonSpaceRefused
from app.services.cloud.person_space_refusals import PersonSpaceRefusals
from app.services.cloud.person_spaces import PersonSpaces

router = APIRouter(prefix='/me')

_REFUSED: dict[int | str, dict[str, Any]] = {
    404: {'description': '`{"error": "space_not_found"}`: no space of yours by that id'},
    409: {
        'description': (
            '`{"error": …, "detail": …}`: `space_limit`, `profile_not_offered`, `space_name_taken`, '
            '`default_space_kept`, `default_space_profile` or `group_local_only`'
        )
    },
}


def _space_target(request: Request, space_id: str) -> None:
    RequestAudit.of(request).set_target(target_type='space', target_id=space_id)


@router.get('/vm-profiles', response_model=MyVmProfiles)
async def my_vm_profiles(caller: ProducerCaller = Depends(require_desktop_person)) -> MyVmProfiles:
    """The profiles the person's group offers for a space, its own first, and how many spaces they may keep."""
    return await PersonSpaces().vm_profiles(caller)


@router.post('/spaces', response_model=PersonSpace, status_code=status.HTTP_201_CREATED, responses=_REFUSED)
async def make_space(
    request: Request, body: NewSpace, caller: ProducerCaller = Depends(require_desktop_person)
) -> Response:
    """A further space of the person's own, on a profile their group offers. Audited."""
    try:
        space = await PersonSpaces().create(caller, body)
    except PersonSpaceRefused as exc:
        return PersonSpaceRefusals.response(exc)
    _space_target(request, space.id)
    RequestAudit.of(request).add_detail(SpaceMadeAudit(space_name=space.name, profile_id=space.profile.id))
    return JSONResponse(status_code=status.HTTP_201_CREATED, content=space.model_dump(mode='json'))


@router.patch('/spaces/{space_id}', response_model=PersonSpace, responses=_REFUSED)
async def change_space(
    request: Request, space_id: str, body: SpaceChange, caller: ProducerCaller = Depends(require_desktop_person)
) -> Response:
    """Rename one of the person's spaces, or move a further one to another profile their group offers. Audited."""
    _space_target(request, space_id)
    try:
        was, now = await PersonSpaces().change(caller, space_id, body)
    except PersonSpaceRefused as exc:
        return PersonSpaceRefusals.response(exc)
    RequestAudit.of(request).add_detail(
        SpaceChangedAudit(
            space_name=Change(was=was.name, now=now.name) if was.name != now.name else None,
            profile_id=Change(was=was.profile.id, now=now.profile.id) if was.profile.id != now.profile.id else None,
        )
    )
    return JSONResponse(content=now.model_dump(mode='json'))


@router.delete('/spaces/{space_id}', status_code=status.HTTP_204_NO_CONTENT, responses=_REFUSED)
async def delete_space(
    request: Request, space_id: str, caller: ProducerCaller = Depends(require_desktop_person)
) -> Response:
    """Delete one of the person's further spaces: its VM is erased. The default space is kept. Audited."""
    _space_target(request, space_id)
    try:
        gone = await PersonSpaces().delete(caller, space_id)
    except PersonSpaceRefused as exc:
        return PersonSpaceRefusals.response(exc)
    RequestAudit.of(request).add_detail(SpaceDeletedAudit(space_name=gone.name, profile_id=gone.profile.id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
