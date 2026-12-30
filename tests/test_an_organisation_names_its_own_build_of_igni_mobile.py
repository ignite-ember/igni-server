"""`MOBILE_APP_ID` names the igni mobile a deployment trusts, for an organisation that builds the app itself.

Apple and Google push only for whoever signed the app, and Ignite Ember
hosts no push relay, so an organisation that wants pushes ships its own
build with an app id of its own. That build then signs in and attests, and
igni's own app does not (docs/devices.md, "Your own build").
"""

from __future__ import annotations

import hashlib

import pytest

from app.config import Settings, settings
from app.services.auth.mobile_app_links import MobileAppLinks
from app.services.auth.native_clients import IGNI_MOBILE, NativeClients, RedirectNotAllowed
from app.services.devices.app_attest import AppAttestVerifier
from app.services.devices.errors import AttestationRefused
from tests.device_attestations import AppAttestor, TEAM_ID

THEIRS = 'com.example.igni'
CLIENT_DATA_HASH = hashlib.sha256(b'binding').digest()


@pytest.fixture
def their_build(monkeypatch):
    monkeypatch.setattr(settings, 'mobile_app_id', THEIRS)


def _authorize(redirect_uri: str):
    return NativeClients().authorize(
        client_id=IGNI_MOBILE,
        redirect_uri=redirect_uri,
        code_challenge='A' * 43,
        code_challenge_method='S256',
        state='s',
    )


def test_igni_s_own_app_is_the_default():
    assert Settings.model_fields['mobile_app_id'].default == 'sh.igni.mobile'


def test_the_sign_in_comes_back_to_their_app_and_no_longer_to_igni_s(their_build):
    assert _authorize(f'{THEIRS}:/auth/callback').redirect_uri == f'{THEIRS}:/auth/callback'
    with pytest.raises(RedirectNotAllowed):
        _authorize('sh.igni.mobile:/auth/callback')


def test_the_app_link_files_name_their_app(their_build):
    links = MobileAppLinks(team_id=TEAM_ID, fingerprints=['AB'])

    assert links.apple().webcredentials.apps == [f'{TEAM_ID}.{THEIRS}']
    assert links.android()[0].target.package_name == THEIRS


def test_app_attest_trusts_their_bundle_id_alone():
    apple = AppAttestor()
    verifier = AppAttestVerifier([apple.root.cert], team_id=TEAM_ID, bundle_id=THEIRS, environment='production')

    key_id, attestation = apple.attest(CLIENT_DATA_HASH, app_id=f'{TEAM_ID}.{THEIRS}')
    kept = verifier.verify(key_id=key_id, attestation_object=attestation, client_data_hash=CLIENT_DATA_HASH)
    assert kept.key_id == key_id

    key_id, attestation = apple.attest(CLIENT_DATA_HASH)
    with pytest.raises(AttestationRefused) as refused:
        verifier.verify(key_id=key_id, attestation_object=attestation, client_data_hash=CLIENT_DATA_HASH)
    assert 'is for another app' in refused.value.reason


@pytest.mark.parametrize('bad', ['', 'igni', 'Com.Example.igni', 'com.example.my-igni', 'com.example.', '1com.igni'])
def test_an_id_a_store_or_a_url_scheme_would_not_take_is_refused(bad):
    with pytest.raises(ValueError, match='MOBILE_APP_ID'):
        Settings(_env_file=None, mobile_app_id=bad)
