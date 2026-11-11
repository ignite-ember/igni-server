"""The band: how many people the licence covers, and what happens past it.

The rules (docs/licence-file.md, "The band"):

* the band counts **actives** — people who did something in the module;
* the band binds **at the point of commitment**, never at the point of work:
  over it, everything keeps working for a grace month, and after that new
  commitments are refused;
* the grace month is 30 days unless the licence says otherwise, and it is
  set **once**, on the first crossing;
* a format-1 band does not bind: it is reported and settled at renewal.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.services.licence import (
    band_verdict,
    BandState,
    Entitlement,
    LicenceKind,
    LicencePayload,
    Module,
    module_band,
)
from tests.licence_kit import EXPIRES, payload2

NOW = datetime(2026, 11, 1, tzinfo=timezone.utc)


def _band(
    modules: dict[Module, Entitlement] | None = None,
    *,
    kind: LicenceKind = LicenceKind.COMMERCIAL,
) -> tuple[LicencePayload, Module]:
    licence = payload2(modules or {Module.CODEINDEX: Entitlement(people=100, expires=EXPIRES)}, kind=kind)
    return licence, Module.CODEINDEX


def test_within_the_band_nothing_is_ever_refused() -> None:
    licence, module = _band()

    verdict = band_verdict(module_band(licence, module), count=100, now=NOW)

    assert (verdict.state, verdict.count, verdict.people) == (BandState.WITHIN, 100, 100)
    assert verdict.allows_new_commitment()
    assert verdict.message is None
    assert verdict.grace_ends is None


def test_over_the_band_the_grace_month_starts_and_nothing_is_refused() -> None:
    licence, module = _band()

    verdict = band_verdict(module_band(licence, module), count=128, now=NOW)

    assert verdict.state is BandState.OVER
    assert verdict.allows_new_commitment()
    assert verdict.over_since == NOW
    assert verdict.grace_ends == NOW + timedelta(days=30)
    assert verdict.days_left == 30
    assert verdict.message == (
        'This licence covers 100 people; the deployment has 128. '
        'Everything keeps working until 1 December 2026 (in 30 days), and new commitments are refused after that.'
    )


def test_after_the_grace_month_new_commitments_are_refused_and_running_work_continues() -> None:
    licence, module = _band()

    verdict = band_verdict(module_band(licence, module), count=128, over_since=NOW, now=NOW + timedelta(days=31))

    assert verdict.state is BandState.OVER_GRACE
    assert not verdict.allows_new_commitment()
    assert verdict.days_left == 0
    assert verdict.message == (
        'This licence covers 100 people; the deployment has 128. '
        'The grace month ended on 1 December 2026: new commitments are refused, '
        'and the work already running continues.'
    )


def test_the_grace_deadline_is_set_once_and_does_not_restart() -> None:
    licence, module = _band()
    band = module_band(licence, module)
    crossed = NOW

    first = band_verdict(band, count=101, over_since=crossed, now=NOW + timedelta(days=5))
    later = band_verdict(band, count=140, over_since=crossed, now=NOW + timedelta(days=5))

    assert first.grace_ends == later.grace_ends == crossed + timedelta(days=30)
    assert (first.days_left, later.days_left) == (25, 25)


def test_the_grace_month_is_thirty_days_unless_the_licence_says_otherwise() -> None:
    licence, module = _band({Module.CODEINDEX: Entitlement(people=100, grace_days=60, expires=EXPIRES)})

    verdict = band_verdict(module_band(licence, module), count=101, now=NOW)

    assert verdict.grace_ends == NOW + timedelta(days=60)
    assert verdict.days_left == 60


def test_a_grace_month_of_zero_days_refuses_at_once() -> None:
    licence, module = _band({Module.CODEINDEX: Entitlement(people=100, grace_days=0, expires=EXPIRES)})

    verdict = band_verdict(module_band(licence, module), count=101, now=NOW)

    assert verdict.state is BandState.OVER_GRACE
    assert verdict.grace_ends == NOW
    assert not verdict.allows_new_commitment()


def test_a_format_one_band_is_reported_and_never_refuses() -> None:
    licence = LicencePayload(
        format=1,
        licence_id='IE-TEST-0042',
        kind=LicenceKind.COMMERCIAL,
        customer='Example Bank N.V.',
        issued=EXPIRES - timedelta(days=365),
        modules={Module.CODEINDEX: Entitlement(users=100, expires=EXPIRES)},
    )
    band = module_band(licence, Module.CODEINDEX)

    assert band.enforced is False
    verdict = band_verdict(band, count=128, now=NOW)

    assert verdict.state is BandState.OVER
    assert verdict.allows_new_commitment()
    assert verdict.grace_ends is None
    assert verdict.message == (
        'This licence covers 100 people; the deployment has 128. Nothing is blocked: the band is adjusted at renewal.'
    )


def test_the_unlimited_tier_has_no_band_and_never_refuses() -> None:
    licence, module = _band({Module.CODEINDEX: Entitlement(people=None, expires=EXPIRES)})
    band = module_band(licence, module)

    assert band.people is None
    verdict = band_verdict(band, count=9000, now=NOW)

    assert verdict.state is BandState.UNBANDED
    assert verdict.allows_new_commitment()
    assert verdict.message is None


def test_the_factory_has_no_band() -> None:
    licence = payload2({Module.FACTORY: Entitlement(expires=EXPIRES)})
    band = module_band(licence, Module.FACTORY)

    assert band.people is None
    assert band_verdict(band, count=10, now=NOW).state is BandState.UNBANDED


def test_a_bigger_licence_made_compliant_by_hand_says_so() -> None:
    licence, module = _band({Module.CODEINDEX: Entitlement(people=200, expires=EXPIRES)})

    verdict = band_verdict(module_band(licence, module), count=128, over_since=NOW, now=NOW + timedelta(days=40))

    assert verdict.state is BandState.WITHIN
    assert verdict.allows_new_commitment()


@pytest.mark.parametrize(
    ('people', 'app_vms', 'expected'),
    [
        (100, None, 100),  # absent means the same number as the band
        (100, 200, 200),
    ],
)
def test_fleets_cap_on_apps_and_spaces_defaults_to_its_band(
    people: int | None, app_vms: int | None, expected: int | None
) -> None:
    entitlement = Entitlement(people=people, expires=EXPIRES)
    if app_vms is not None:
        entitlement = Entitlement(people=people, app_vms=app_vms, expires=EXPIRES)
    licence = payload2({Module.FLEET: entitlement})

    assert licence.app_cap(Module.FLEET) == expected


def test_fleets_cap_on_apps_and_spaces_can_be_uncapped() -> None:
    licence = payload2({Module.FLEET: Entitlement(people=100, app_vms=None, expires=EXPIRES)})

    assert licence.app_cap(Module.FLEET) is None


def test_a_format_one_licence_caps_fleets_apps_at_its_band_as_it_always_did() -> None:
    licence = LicencePayload(
        format=1,
        licence_id='IE-TEST-0042',
        kind=LicenceKind.COMMERCIAL,
        customer='Example Bank N.V.',
        issued=EXPIRES - timedelta(days=365),
        modules={Module.FLEET: Entitlement(users=200, expires=EXPIRES)},
    )

    assert licence.app_cap(Module.FLEET) == 200
    assert licence.band(Module.FLEET) == 200


def test_only_fleet_carries_a_cap_on_apps_and_spaces() -> None:
    licence = payload2({Module.CODEINDEX: Entitlement(people=100, expires=EXPIRES)})

    assert licence.app_cap(Module.CODEINDEX) is None
