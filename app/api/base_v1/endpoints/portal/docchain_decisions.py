"""The organisation's watch of decisions in DocChain: read it, set it, drop it (`docs/docchain-decisions.md`).

Where DocChain is to send the events, and which watch igni server takes them from. The secret is written, never read
back. An org admin in theirs, the super admin in any; each set and each drop is in the audit trail.
"""

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.base_v1.schema.docchain_decisions import DecisionWatchSet, DecisionWatchView
from app.middlewares.request_audit import RequestAudit
from app.security.org_authority import OrgAuthority, require_org_authority
from app.services.docchain.decision_watch import DecisionWatch, NoDocChain, WatchTaken

router = APIRouter()


@router.get('/orgs/{org_id}/docchain/decision-watch', response_model=DecisionWatchView)
async def read(org_id: str, authority: OrgAuthority = Depends(require_org_authority)) -> DecisionWatchView:
    """The URL to give DocChain's webhook, and the watch set, if any."""
    return await DecisionWatch().view(authority.org_id)


@router.put('/orgs/{org_id}/docchain/decision-watch', response_model=DecisionWatchView)
async def put(
    request: Request,
    org_id: str,
    body: DecisionWatchSet,
    authority: OrgAuthority = Depends(require_org_authority),
) -> DecisionWatchView:
    """Take the organisation's decisions from this watch, checked with this secret, in place of any set before."""
    try:
        view = await DecisionWatch().set(authority.org_id, body)
    except NoDocChain as missing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail='This organisation has not approved a DocChain service'
        ) from missing
    except WatchTaken as taken:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail='That watch is kept for another organisation'
        ) from (taken)
    RequestAudit.of(request).set_target(target_type='docchain_watch', target_id=body.watch_id)
    return view


@router.delete('/orgs/{org_id}/docchain/decision-watch', status_code=status.HTTP_204_NO_CONTENT)
async def drop(request: Request, org_id: str, authority: OrgAuthority = Depends(require_org_authority)) -> Response:
    """Take no more events: any DocChain sends after this is refused."""
    await DecisionWatch().forget(authority.org_id)
    RequestAudit.of(request).set_target(target_type='docchain_watch', target_id=authority.org_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
