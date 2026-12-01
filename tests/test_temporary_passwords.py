"""The temporary passwords an admin hands on: long, random, and acceptable as a chosen password would be."""

from __future__ import annotations

import pytest

from app.api.base_v1.schema.auth import _validate_password_strength
from app.services.auth.temporary_passwords import LENGTH, TemporaryPasswords


class TestTemporaryPasswords:
    def test_each_is_the_full_length(self):
        assert all(len(TemporaryPasswords().issue()) == LENGTH for _ in range(50))

    @pytest.mark.parametrize('length', [4, 12, 32])
    def test_the_length_is_the_one_asked_for(self, length):
        assert len(TemporaryPasswords(length=length).issue()) == length

    def test_each_passes_the_strength_rules_even_at_the_shortest(self):
        for _ in range(200):
            password = TemporaryPasswords(length=8).issue()
            assert _validate_password_strength(password) == password

    def test_none_repeats(self):
        issued = {TemporaryPasswords().issue() for _ in range(500)}

        assert len(issued) == 500

    def test_the_first_four_are_not_always_one_of_each_class_in_order(self):
        """Shuffled: a fixed upper-lower-digit-symbol prefix would be known to anyone reading the code."""
        prefixes = {TemporaryPasswords().issue()[:1].isupper() for _ in range(200)}

        assert prefixes == {True, False}
