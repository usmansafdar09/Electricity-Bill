"""Tests for the split engine. Run from the project root:

    python -m unittest discover -s tests

Numbers here are ILLUSTRATIVE, chosen to make the arithmetic easy to check.
They are not real tariff data.
"""
import json
import sys
import unittest
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from split import ReconcileError, apportion_energy_charge, split_bill  # noqa: E402

RATES = {"capacity": 15, "energy": 9, "delivery": 6}  # shares 50% / 30% / 20%


class SplitTests(unittest.TestCase):
    def test_apportionment_adds_back_exactly(self):
        parts = apportion_energy_charge("1000.01", RATES)
        self.assertEqual(sum(parts.values()), Decimal("1000.01"))

    def test_shares_follow_rates(self):
        parts = apportion_energy_charge(1000, RATES)
        self.assertEqual(parts["capacity"], Decimal("500.00"))
        self.assertEqual(parts["energy"], Decimal("300.00"))
        self.assertEqual(parts["delivery"], Decimal("200.00"))

    def test_split_reconciles(self):
        result = split_bill(
            energy_charge=1000, component_rates=RATES,
            adjustments={"FCA": 20, "QTA": 5},
            taxes={"GST": 180, "Income tax": 10},
            surcharge=30, amount_payable=1245,
        )
        self.assertEqual(result["total"], Decimal("1245.00"))

    def test_mismatch_is_refused(self):
        with self.assertRaises(ReconcileError):
            split_bill(energy_charge=1000, component_rates=RATES, amount_payable=1500)

    def test_unmapped_line_is_kept_not_guessed(self):
        result = split_bill(
            energy_charge=1000, component_rates=RATES,
            unmapped={"Fixed charges": 75}, amount_payable=1075,
        )
        self.assertEqual(result["buckets"]["unmapped"], Decimal("75.00"))


class RealBillTests(unittest.TestCase):
    """The March 2023 IESCO bill in tests/fixtures (identifiers removed)."""

    @classmethod
    def setUpClass(cls):
        path = Path(__file__).parent / "fixtures" / "iesco_2023-03.json"
        cls.bill = json.loads(path.read_text())

    def test_printed_rates_reproduce_printed_lines(self):
        b = self.bill
        # Cost of electricity is one flat rate times all units, not per slab.
        self.assertEqual(round(b["units"] * b["billed_rate_per_unit"]), b["lines"]["cost_of_electricity"])
        self.assertAlmostEqual(b["units"] * b["fc_surcharge_rate_per_unit"], b["lines"]["fc_surcharge"], places=2)
        # FPA uses the units of the month it relates to (Jan), not this bill's units.
        f = b["fpa"]
        self.assertAlmostEqual(f["units_in_that_month"] * f["rate_per_unit"], b["lines"]["fuel_price_adjustment"], places=2)

    def test_real_bill_reconciles(self):
        b, ln = self.bill, self.bill["lines"]
        result = split_bill(
            energy_charge=ln["cost_of_electricity"],
            # Illustrative component rates: reconciliation does not depend on them.
            component_rates=RATES,
            adjustments={"FPA": ln["fuel_price_adjustment"], "QTA/DMC": ln["qta_dmc"]},
            taxes={
                "Electricity duty": ln["electricity_duty"], "GST": ln["gst"],
                "GST on FPA": ln["gst_on_fpa"], "ED on FPA": ln["electricity_duty_on_fpa"],
                "TV fee": ln["tv_fee"],
            },
            surcharge=ln["fc_surcharge"],
            # FPA with its GST and duty is rounded up separately by the bill.
            fpa_group=ln["fuel_price_adjustment"] + ln["gst_on_fpa"] + ln["electricity_duty_on_fpa"],
            amount_payable=b["printed_totals"]["payable_within_due_date"],
        )
        # The bill rounds 15,334.42 up to 15,335 and 316.67 up to 317.
        self.assertEqual(result["total"], Decimal("15651.09"))
        self.assertEqual(result["rounding"], Decimal("0.91"))
        self.assertEqual(result["gap"], Decimal("0"))

    def test_two_roundups_can_exceed_one_rupee(self):
        # 1000.40 -> 1001 and 10.40 -> 11 add Rs1.20 of rounding to 1010.80:
        # more than the old Rs1 tolerance, and still reconciles when modelled.
        result = split_bill(
            energy_charge="1000.40", component_rates=RATES,
            adjustments={"FPA": "10.40"}, fpa_group="10.40",
            amount_payable=1012,
        )
        self.assertEqual(result["rounding"], Decimal("1.20"))
        self.assertEqual(result["gap"], Decimal("0"))

if __name__ == "__main__":
    unittest.main()
