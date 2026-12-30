"""This host names igni mobile in its app-link files, which carry no sign-in.

igni mobile's sign-in comes back on a private-use scheme, the same for
every customer's domain (SRV-3; `test_igni_mobile_signs_in_with_pkce.py`).
The files a phone reads before it hands one of this host's links to an
app stay for links the app may claim later: iOS reads
`/.well-known/apple-app-site-association`, Android
`/.well-known/assetlinks.json`. Each names the app by what only its
signer knows, so each answers 404 until that is set, rather than a file
that names nobody and is cached by phones that way. The iOS file claims
no path: a sign-in redirect there would be a second way in.
"""

from __future__ import annotations

import pytest

from app.config import Settings, settings
from app.services.auth.mobile_app_links import APP_LINK_PATHS

pytestmark = pytest.mark.anyio

TEAM_ID = 'ABCDE12345'
FINGERPRINT = ':'.join(['AB'] * 32)
ROOT = 'http://test'


@pytest.fixture
def unconfigured(monkeypatch):
    monkeypatch.setattr(settings, 'mobile_ios_team_id', '')
    monkeypatch.setattr(settings, 'mobile_android_cert_fingerprints', [])


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setattr(settings, 'public_base_url', 'https://igni.acme.test')
    monkeypatch.setattr(settings, 'mobile_ios_team_id', TEAM_ID)
    monkeypatch.setattr(settings, 'mobile_android_cert_fingerprints', [FINGERPRINT])


class TestUntilTheSignerIsKnown:
    async def test_neither_file_is_served(self, client, unconfigured):
        apple = await client.get(f'{ROOT}/.well-known/apple-app-site-association')
        android = await client.get(f'{ROOT}/.well-known/assetlinks.json')

        assert (apple.status_code, android.status_code) == (404, 404)
        assert apple.json() == {'detail': 'MOBILE_IOS_TEAM_ID is not set on this deployment'}
        assert android.json() == {'detail': 'MOBILE_ANDROID_CERT_FINGERPRINTS is not set on this deployment'}


class TestTheAppleAppSiteAssociation:
    async def test_it_names_the_app_and_claims_no_path(self, client, configured):
        resp = await client.get(f'{ROOT}/.well-known/apple-app-site-association', follow_redirects=False)

        assert resp.status_code == 200, resp.text
        assert resp.headers['content-type'] == 'application/json'
        assert resp.json() == {
            'applinks': {
                'details': [
                    {
                        'appIDs': ['ABCDE12345.sh.igni.mobile'],
                        'components': [],
                    }
                ]
            },
            'webcredentials': {'apps': ['ABCDE12345.sh.igni.mobile']},
        }

    def test_no_sign_in_path_is_claimed(self):
        """The old HTTPS redirect is gone, and nothing on this host is a sign-in link the app takes."""
        assert APP_LINK_PATHS == []


class TestTheAssetLinks:
    async def test_it_names_the_package_and_its_signing_certificates(self, client, configured):
        resp = await client.get(f'{ROOT}/.well-known/assetlinks.json', follow_redirects=False)

        assert resp.status_code == 200, resp.text
        assert resp.headers['content-type'] == 'application/json'
        assert resp.json() == [
            {
                'relation': ['delegate_permission/common.handle_all_urls'],
                'target': {
                    'namespace': 'android_app',
                    'package_name': 'sh.igni.mobile',
                    'sha256_cert_fingerprints': [FINGERPRINT],
                },
            }
        ]


class TestWhereTheyAreServed:
    @pytest.mark.parametrize('name', ['apple-app-site-association', 'assetlinks.json'])
    async def test_at_the_root_and_cacheable_not_under_v1(self, client, configured, name):
        at_root = await client.get(f'{ROOT}/.well-known/{name}', follow_redirects=False)
        under_v1 = await client.get(f'/.well-known/{name}', follow_redirects=False)

        assert at_root.status_code == 200
        assert at_root.headers['cache-control'] == 'public, max-age=3600'
        assert under_v1.status_code == 404


class TestTheSettingsRefuseWhatWouldClaimNothing:
    def test_a_team_id_must_look_like_apples(self):
        with pytest.raises(ValueError, match='not an Apple Team ID'):
            Settings(mobile_ios_team_id='abcde12345')
        assert Settings(mobile_ios_team_id=f' {TEAM_ID} ').mobile_ios_team_id == TEAM_ID

    def test_a_fingerprint_must_be_a_sha256_and_is_compared_upper_case(self):
        with pytest.raises(ValueError, match='not a SHA-256 fingerprint'):
            Settings(mobile_android_cert_fingerprints=['AB:CD'])
        lower = ':'.join(['ab'] * 32)
        assert Settings(mobile_android_cert_fingerprints=[lower, '']).mobile_android_cert_fingerprints == [FINGERPRINT]
