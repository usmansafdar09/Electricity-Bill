import sys, unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine.components import load_component_rates
from engine.split import apportion_energy_charge

CSV = Path(__file__).resolve().parent.parent / "data" / "reference" / "tariff_component_iesco_cy2026.csv"


class ComponentTests(unittest.TestCase):
    def test_rates_map_to_buckets(self):
        r = load_component_rates(CSV, "IESCO", date(2026, 6, 15))
        self.assertEqual(r["capacity"], Decimal("14.3259"))
        self.assertEqual(r["energy"], Decimal("8.7861"))
        self.assertEqual(r["delivery"], Decimal("1.7993") + Decimal("3.2867"))
        self.assertEqual(sum(r.values()), Decimal("28.1980"))  # NEPRA avg Rs28.20

    def test_outside_period_refused(self):
        with self.assertRaises(LookupError):
            load_component_rates(CSV, "IESCO", date(2027, 1, 1))

    def test_other_disco_refused(self):
        with self.assertRaises(LookupError):
            load_component_rates(CSV, "LESCO", date(2026, 6, 15))

    def test_apportion_with_real_shares(self):
        r = load_component_rates(CSV, "IESCO", date(2026, 6, 15))
        parts = apportion_energy_charge(1000, r)
        self.assertEqual(sum(parts.values()), Decimal("1000.00"))
        self.assertEqual(parts["capacity"], Decimal("508.05"))  # 1000 * 14.3259 / 28.1980 = 508.052


if __name__ == "__main__":
    unittest.main()
