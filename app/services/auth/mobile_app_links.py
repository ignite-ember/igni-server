"""What this host tells a phone about igni mobile, for links it may claim later.

Not part of sign-in. igni mobile's sign-in comes back on a private-use
scheme (`native_clients.py`), because each customer's server has its own
domain, which an Android App Link cannot follow, and a Universal Link to
a customer's domain works only where the MDM adds it as a managed
associated domain. These files stay for links igni mobile may claim on
this host later; today the iOS file claims no path (`APP_LINK_PATHS`),
and Android's names the app but cannot narrow it (Digital Asset Links
has no paths; the app's manifest would name them).

Each names the app by what only whoever signs the build knows: Apple's
Team ID (`MOBILE_IOS_TEAM_ID`), the Android signing certificates
(`MOBILE_ANDROID_CERT_FINGERPRINTS`). Without it there is nothing true
to say, so the file is not served at all, rather than served empty and
cached that way by the phone.
"""

from __future__ import annotations

from app.api.base_v1.schema.app_links import (
    AppleAppSiteAssociation,
    AppLinkComponent,
    AppLinkDetail,
    AppLinks,
    AssetLink,
    AssetLinkTarget,
    WebCredentials,
)
from app.config import settings
from app.services.auth.native_clients import IGNI_MOBILE_APP_ID

#: The paths on this host that igni mobile claims as Universal Links: none
#: yet. Sign-in does not use one.
APP_LINK_PATHS: list[str] = []


class MobileAppLinks:
    """The app-site association and the asset links for igni mobile, once configured."""

    def __init__(
        self,
        *,
        team_id: str | None = None,
        fingerprints: list[str] | None = None,
    ) -> None:
        self._team_id = team_id if team_id is not None else settings.mobile_ios_team_id
        self._fingerprints = fingerprints if fingerprints is not None else settings.mobile_android_cert_fingerprints

    def apple(self) -> AppleAppSiteAssociation | None:
        if not self._team_id:
            return None
        app_id = f'{self._team_id}.{IGNI_MOBILE_APP_ID}'
        return AppleAppSiteAssociation(
            applinks=AppLinks(
                details=[
                    AppLinkDetail(
                        app_ids=[app_id],
                        components=[AppLinkComponent(path=path, comment='igni mobile') for path in APP_LINK_PATHS],
                    )
                ]
            ),
            webcredentials=WebCredentials(apps=[app_id]),
        )

    def android(self) -> list[AssetLink] | None:
        if not self._fingerprints:
            return None
        return [
            AssetLink(
                target=AssetLinkTarget(package_name=IGNI_MOBILE_APP_ID, sha256_cert_fingerprints=self._fingerprints)
            )
        ]
