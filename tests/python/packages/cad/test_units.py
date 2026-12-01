"""The units a project is designed and drawn in (``cad._internal.units``)."""

from __future__ import annotations

import unittest

from tests.python.support.paths import add_repo_path

add_repo_path("packages/cad/src")

from cad._internal import units  # noqa: E402


class UnitsTest(unittest.TestCase):
    def test_each_unit_is_its_millimetres(self) -> None:
        self.assertEqual({name: units.unit(name).mm_per for name in units.UNITS},
                         {"mm": 1.0, "cm": 10.0, "in": 25.4, "m": 1000.0, "km": 1_000_000.0, "ft": 304.8})

    def test_a_script_holds_each_unit_to_the_millimetres_millionth_or_as_it_always_did(self) -> None:
        self.assertEqual({name: units.unit(name).code_places for name in units.UNITS},
                         {"mm": 6, "cm": 7, "in": 6, "m": 9, "km": 12, "ft": 6})
        # A sketch's unit, by its millimetres: the table's, else the millimetre's.
        self.assertEqual((units.code_places(1e6), units.code_places(25.4), units.code_places(10.0)), (12, 6, 7))

    def test_an_unknown_unit_is_refused_naming_the_ones_there_are(self) -> None:
        with self.assertRaisesRegex(ValueError, "mm, cm, in, m, km, ft"):
            units.unit("yd")

    def test_a_script_names_its_unit_by_name_and_value(self) -> None:
        self.assertIs(units.scripted("INCH", 25.4), units.IN)
        self.assertIs(units.scripted("M", 1000), units.M)
        self.assertIs(units.scripted("km", 1e6), units.KM)
        self.assertIs(units.scripted("Centimetres", 10), units.CM)
        self.assertIs(units.scripted("FEET", 304.8), units.FT)

    def test_a_name_with_another_value_is_not_a_unit(self) -> None:
        self.assertIsNone(units.scripted("M", 2))
        self.assertIsNone(units.scripted("INCH", 1000.0))
        self.assertIsNone(units.scripted("M", True))
        self.assertTrue(units.is_script_name("m"))
        self.assertFalse(units.is_script_name("WIDTH"))


if __name__ == "__main__":
    unittest.main()
