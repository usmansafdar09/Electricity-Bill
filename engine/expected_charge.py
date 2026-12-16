"""Expected "cost of electricity" from the IESCO retail tariff guide.

WHY this exists
- The bill's "cost of electricity" line is one rate times all units. The guide
  lists the rate for each slab, so the app can show what the guide implies and
  compare it with the bill. A mismatch is a prompt to recheck inputs (tariff
  period, protected status, units), NOT an accusation of a billing error.
- Unprotected consumers pay the rate of the slab their TOTAL units fall in, on
  all units. This is inferred from the format sample bill and the guide's note
  that only protected consumers get one previous slab's benefit; confirm it
  against a 2026 bill before relying on it.

Not covered yet: fixed charges, protected-consumer eligibility rules, the
protected "one previous slab" benefit, time-of-use and prepaid tariffs. The
guide does not say who qualifies as Life Line, so the caller must say so.
"""
import csv
import re
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

DEFAULT_TARIFF = Path(__file__).resolve().parents[1] / "data" / "reference" / "iesco_retail_tariff_2026-02.csv"
TOLERANCE = Decimal("1.00")  # bills round each line up, so allow Rs1


def load_tariff(path=DEFAULT_TARIFF):
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _bounds(slab):
    """Return (low, high) units for a slab label, or None if it has no slab."""
    s = slab.lower()
    m = re.match(r"up to (\d+) units", s)
    if m:
        return 0, int(m.group(1))
    m = re.match(r"above (\d+) units", s)
    if m:
        return int(m.group(1)) + 1, float("inf")
    m = re.match(r"0*(\d+)-(\d+) units", s)
    if m:
        return int(m.group(1)), int(m.group(2))
    return None  # time-of-use, prepaid and similar rows have no unit slab


def find_slab(rows, category, consumer_type, units, lifeline=False):
    """Pick the tariff row whose slab holds `units`."""
    matches = []
    for r in rows:
        if r["category"] != category or r["consumer_type"].lower() != consumer_type.lower():
            continue
        if ("life line" in r["slab"].lower()) != lifeline:
            continue  # Life Line rows only for Life Line consumers
        b = _bounds(r["slab"])
        if b and b[0] <= units <= b[1]:
            matches.append((b[1] - b[0], r))
    if not matches:
        raise LookupError(f"no slab for {units} units in {category} / {consumer_type}")
    # If slabs overlap, the narrowest one is the most specific.
    return min(matches, key=lambda m: m[0])[1]


def expected_charge(units, rate_per_kwh):
    """Units times rate, to the paisa. Decimal avoids float noise."""
    return (Decimal(str(units)) * Decimal(str(rate_per_kwh))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )


def check_cost_of_electricity(units, billed_cost, category="A-1 Residential",
                              consumer_type="Un-protected", lifeline=False, rows=None):
    """Compare the billed cost of electricity with the guide's slab rate."""
    rows = rows if rows is not None else load_tariff()
    slab = find_slab(rows, category, consumer_type, units, lifeline)
    expected = expected_charge(units, slab["variable_rs_per_kwh_regular_or_offpeak"])
    diff = Decimal(str(billed_cost)) - expected
    return {
        "slab": slab["slab"],
        "rate_per_kwh": Decimal(slab["variable_rs_per_kwh_regular_or_offpeak"]),
        "expected": expected,
        "billed": Decimal(str(billed_cost)),
        "difference": diff,
        "status": "matches" if abs(diff) <= TOLERANCE else "differs",
        # Shown for information only; not part of the check above.
        "fixed_charge_rs_per_kw_month": slab["fixed_charge_rs_per_kw_month"] or None,
    }
