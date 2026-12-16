"""Tests for the 2026 IESCO slab check. Run from the project root:

    python -m unittest discover -s tests

Expected values come straight from the Feb 2026 tariff guide
(SRO 279(I)/2026) as recorded in data/reference/iesco_retail_tariff_2026-02.csv.
"""
import sys
import unittest
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from expected_charge import check_cost_of_electricity, find_slab, load_tariff  # noqa: E402

ROWS = load_tariff()


class SlabTests(unittest.TestCase):
    def rate(self, units, consumer_type, lifeline=False):
        row = find_slab(ROWS, "A-1 Residential", consumer_type, units, lifeline)
        return Decimal(row["variable_rs_per_kwh_regular_or_offpeak"])

    def test_unprotected_slab_edges(self):
        self.assertEqual(self.rate(100, "Un-protected"), Decimal("22.44"))
        self.assertEqual(self.rate(101, "Un-protected"), Decimal("28.91"))
        self.assertEqual(self.rate(400, "Un-protected"), Decimal("36.46"))
        self.assertEqual(self.rate(701, "Un-protected"), Decimal("47.20"))

    def test_protected_slabs(self):
        self.assertEqual(self.rate(150, "Protected"), Decimal("13.01"))
        self.assertEqual(self.rate(100, "Protected"), Decimal("10.54"))

    def test_life_line_only_when_asked(self):
        self.assertEqual(self.rate(40, "Protected", lifeline=True), Decimal("3.95"))
        # Without the Life Line flag, 40 units uses the ordinary protected slab.
        self.assertEqual(self.rate(40, "Protected"), Decimal("10.54"))

    def test_check_matches_when_billed_equals_guide(self):
        r = check_cost_of_electricity(393, "14328.78")  # 393 x 36.46
        self.assertEqual(r["status"], "matches")
        self.assertEqual(r["expected"], Decimal("14328.78"))

    def test_check_allows_rs1_rounding(self):
        self.assertEqual(check_cost_of_electricity(393, 14329)["status"], "matches")

    def test_check_flags_a_different_amount(self):
        r = check_cost_of_electricity(393, 10033)  # the 2023 sample's amount
        self.assertEqual(r["status"], "differs")

    def test_units_with_no_slab_raise(self):
        with self.assertRaises(LookupError):
            find_slab(ROWS, "Unknown category", "Un-protected", 100)


if __name__ == "__main__":
    unittest.main()
