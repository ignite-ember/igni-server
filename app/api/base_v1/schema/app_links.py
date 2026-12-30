"""The files a phone reads before it hands one of this host's links to an app.

Their shapes are Apple's and Google's, not ours, hence the aliases: the
field names on the wire (`appIDs`, `/`) are not Python names.

* `apple-app-site-association`: Apple's "Supporting associated domains".
  `applinks` lists the paths the app takes as Universal Links (none
  yet: sign-in uses a private-use scheme); `webcredentials` associates
  the app with this host for shared credentials and passkeys.
* `assetlinks.json`: Google's Digital Asset Links, which Android checks
  to verify an App Link.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class _WireModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True)


class AppLinkComponent(_WireModel):
    """One path the app claims, matched exactly: `/` is a path pattern with no wildcard in it."""

    path: str = Field(serialization_alias='/')
    comment: str


class AppLinkDetail(_WireModel):
    app_ids: list[str] = Field(serialization_alias='appIDs')
    components: list[AppLinkComponent]


class AppLinks(_WireModel):
    details: list[AppLinkDetail]


class WebCredentials(_WireModel):
    apps: list[str]


class AppleAppSiteAssociation(_WireModel):
    applinks: AppLinks
    webcredentials: WebCredentials


class AssetLinkTarget(_WireModel):
    namespace: str = 'android_app'
    package_name: str
    sha256_cert_fingerprints: list[str]


class AssetLink(_WireModel):
    #: Every link on this host may open the app; which paths it takes is
    #: the app's manifest's to say, and it says one.
    relation: list[str] = ['delegate_permission/common.handle_all_urls']
    target: AssetLinkTarget
