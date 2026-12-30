"""`/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.

At the root, not under `/v1`: Apple and Android fetch them from exactly
there, by HTTPS, with no redirect followed. The Helm chart's ingress
already sends `/.well-known` to the API, for the OpenID metadata and the
signing keys (`app/api/base_v1/endpoints/identity/discovery.py`).
`app/services/auth/mobile_app_links.py` says what they contain and why
each answers 404 until it is configured.

Apple's file has no extension and must still be served as JSON, which is
why both responses set the type rather than leaving it to a filename.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import JSONResponse

from app.services.auth.mobile_app_links import MobileAppLinks

router = APIRouter()

#: An hour, like the signing keys. Apple's CDN keeps its own copy longer
#: regardless; a change of Team ID reaches phones on Apple's schedule.
_CACHE = {'Cache-Control': 'public, max-age=3600'}


@router.get('/.well-known/apple-app-site-association', tags=['igni mobile'])
async def apple_app_site_association() -> JSONResponse:
    association = MobileAppLinks().apple()
    if association is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail='MOBILE_IOS_TEAM_ID is not set on this deployment')
    return JSONResponse(association.model_dump(by_alias=True, mode='json'), headers=_CACHE)


@router.get('/.well-known/assetlinks.json', tags=['igni mobile'])
async def asset_links() -> JSONResponse:
    links = MobileAppLinks().android()
    if links is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, detail='MOBILE_ANDROID_CERT_FINGERPRINTS is not set on this deployment'
        )
    return JSONResponse([link.model_dump(by_alias=True, mode='json') for link in links], headers=_CACHE)
