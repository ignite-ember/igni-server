"""The running limits resolve level by level, one test per rule (`docs/service-identity.md` §11.5).

Server, then organisation (its ceiling, then its own limit under it), then
app and profile. A null value inherits; a limit is the smaller of the two
levels, a null side ignored; an app's priority is clamped to its range.
"""

from __future__ import annotations

from app.api.base_v1.schema.capacity_document import ServerCapacity
from app.api.base_v1.schema.capacity_limits import (
    AppCapacityBody,
    CapacityCapsBody,
    OrgCapacityStored,
    ProfileCapacityBody,
)
from app.api.base_v1.schema.cloud_live import CloudLiveReport, LiveVm
from app.services.cloud.capacity_limits import CapacityLimits
from app.services.cloud.capacity_settings import CapacitySettings

SERVER = ServerCapacity(max_running=20, count_people=False, priority=5, max_wait_s=900, aging_step_s=60)
OPEN = SERVER.model_copy(update={'max_running': None})


def _org(server: ServerCapacity = SERVER, **stored: object):
    return CapacityLimits.org(server, OrgCapacityStored(**stored))


def test_the_server_row_is_what_an_organisation_without_its_own_gets():
    server = CapacityLimits.server(
        CapacityCapsBody(max_running=7, count_people=True, default_priority=3, max_wait_s=120, aging_step_s=30)
    )
    assert server == ServerCapacity(max_running=7, count_people=True, priority=3, max_wait_s=120, aging_step_s=30)
    org = _org(server)
    assert (org.ceiling, org.max_running, org.count_people, org.priority, org.max_wait_s) == (7, 7, True, 3, 120)


class TestTheOrganisationsCeiling:
    def test_its_own_ceiling_replaces_the_servers(self):
        assert _org(max_running=40).ceiling == 40

    def test_without_one_it_is_the_servers(self):
        assert _org().ceiling == 20

    def test_with_neither_there_is_no_limit(self):
        assert (_org(OPEN).ceiling, _org(OPEN).max_running) == (None, None)


class TestTheOrganisationsLimit:
    def test_it_is_the_smaller_of_its_own_and_the_ceiling(self):
        assert _org(max_running=10, own_max_running=6).max_running == 6
        assert _org(max_running=10, own_max_running=12).max_running == 10

    def test_a_null_side_is_ignored(self):
        assert _org(max_running=10).max_running == 10
        assert _org(OPEN, own_max_running=6).max_running == 6


def test_counting_people_inherits_and_can_be_turned_either_way():
    assert _org().count_people is False
    assert _org(count_people=True).count_people is True
    assert _org(SERVER.model_copy(update={'count_people': True}), count_people=False).count_people is False


def test_the_priority_inherits_the_servers_default():
    assert (_org().priority, _org(priority=8).priority) == (5, 8)


class TestTheAppsRange:
    def test_by_default_an_app_cannot_differ_from_its_organisation(self):
        org = _org(priority=7)
        assert (org.app_priority_min, org.app_priority_max) == (7, 7)

    def test_a_super_admin_opens_it(self):
        org = _org(priority=5, app_priority_min=3, app_priority_max=8)
        assert (org.app_priority_min, org.app_priority_max) == (3, 8)


def test_the_longest_wait_inherits_the_servers():
    assert (_org().max_wait_s, _org(max_wait_s=300).max_wait_s) == (900, 300)


class TestAnApp:
    def test_its_limit_is_at_most_the_organisations(self):
        org = _org(own_max_running=10)
        assert CapacityLimits.app(org, AppCapacityBody(max_running=2)).max_running == 2
        assert CapacityLimits.app(org, AppCapacityBody(max_running=50)).max_running == 10

    def test_a_null_side_is_ignored_both_null_is_no_limit(self):
        assert CapacityLimits.app(_org(own_max_running=10), AppCapacityBody()).max_running == 10
        assert CapacityLimits.app(_org(OPEN), AppCapacityBody(max_running=3)).max_running == 3
        assert CapacityLimits.app(_org(OPEN), AppCapacityBody()).max_running is None

    def test_its_priority_inherits_and_is_clamped_to_the_range(self):
        org = _org(priority=5, app_priority_min=4, app_priority_max=6)
        assert CapacityLimits.app(org, AppCapacityBody()).priority == 5
        assert CapacityLimits.app(org, AppCapacityBody(priority=6)).priority == 6
        assert CapacityLimits.app(org, AppCapacityBody(priority=9)).priority == 6
        assert CapacityLimits.app(org, AppCapacityBody(priority=1)).priority == 4


class TestAProfile:
    def test_its_limit_is_at_most_the_organisations(self):
        org = _org(own_max_running=4)
        assert CapacityLimits.profile(org, ProfileCapacityBody(max_running=3)).max_running == 3
        assert CapacityLimits.profile(org, ProfileCapacityBody(max_running=9)).max_running == 4
        assert CapacityLimits.profile(_org(OPEN), ProfileCapacityBody()).max_running is None


class TestWhoCounts:
    """A space counts toward its organisation like its app; a person only where people are counted."""

    def _snapshot(self) -> CloudLiveReport:
        vms = [
            LiveVm(org_id='o', kind='app', producer_id='a1', state='running'),
            LiveVm(org_id='o', kind='space', producer_id='s1', state='working'),
            LiveVm(org_id='o', kind='person', producer_id='p1', state='idle'),
            LiveVm(org_id='o', kind='app', producer_id='a2', state='paused'),
            LiveVm(org_id='other', kind='app', producer_id='a3', state='running'),
        ]
        return CloudLiveReport(taken_at='2026-12-07T10:00:00Z', interval_s=5, vms=vms)

    def test_apps_and_spaces_count_and_a_paused_vm_does_not(self):
        assert CapacitySettings.running(self._snapshot(), 'o', _org()) == 2

    def test_a_person_counts_where_people_are_counted(self):
        assert CapacityLimits.counted_kinds(_org()) == ('app', 'space')
        assert CapacitySettings.running(self._snapshot(), 'o', _org(count_people=True)) == 3


class TestWhatIsCapped:
    def test_an_own_limit_above_a_lowered_ceiling_is_kept_and_served_clamped(self):
        stored = OrgCapacityStored(max_running=5, own_max_running=8)
        org = CapacityLimits.org(SERVER, stored)
        assert (org.max_running, CapacityLimits.org_capped_by(stored, org)) == (5, 'server')
        assert CapacityLimits.org_capped_by(OrgCapacityStored(own_max_running=8), _org(own_max_running=8)) is None

    def test_an_app_or_profile_limit_above_the_organisations_says_so(self):
        org = _org(own_max_running=4)
        assert CapacityLimits.capped_by_org(6, org) == 'organisation'
        assert (CapacityLimits.capped_by_org(4, org), CapacityLimits.capped_by_org(None, org)) == (None, None)
