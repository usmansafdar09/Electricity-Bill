"""Bill split engine: turns one household bill into buckets.

WHY this file exists in this shape
- The slab "energy charge" on a bill does not name its parts, so we apportion
  it using the regulator's published component rates (capacity, energy,
  delivery). This is an apportionment, not an invoice line, and the app must
  label it as such.
- Taxes, adjustments (FCA/QTA) and the circular-debt surcharge are printed on
  the bill, so they are read directly and never estimated.
- Any bill line we cannot map goes to "unmapped" instead of being guessed, so
  the split always reconciles and nothing is hidden.
- Money uses Decimal so rounding never creates phantom rupees.

All numbers used in tests are ILLUSTRATIVE. Real rates come from
data/ files, each linked to a source_document row.
"""
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP

# Largest gap (in rupees) allowed between the payable amount we expect (lines
# plus the bill's own round-up) and the amount printed. Only a safety margin now
# that the round-up is modelled.
TOLERANCE = Decimal("1.00")

APPORTIONED = ("capacity", "energy", "delivery")


class ReconcileError(ValueError):
    """The split does not add up to the amount payable on the bill."""


def _d(value) -> Decimal:
    # str() first so floats like 0.1 do not carry binary noise into Decimal.
    return Decimal(str(value))


def _money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _ceil_rupee(value: Decimal) -> Decimal:
    return value.quantize(Decimal("1"), rounding=ROUND_CEILING)


def apportion_energy_charge(energy_charge, component_rates) -> dict:
    """Split the billed slab energy charge by NEPRA component shares.

    component_rates: per-unit rates for capacity, energy and delivery for the
    user's DISCO, category and period (from the tariff_component table).
    The three parts always add back to the billed charge exactly: the last
    part takes the rounding remainder.
    """
    rates = {k: _d(component_rates[k]) for k in APPORTIONED}
    total_rate = sum(rates.values())
    if total_rate <= 0:
        raise ValueError("component rates must sum to a positive number")

    charge = _d(energy_charge)
    parts = {}
    running = Decimal("0")
    for key in APPORTIONED[:-1]:
        parts[key] = _money(charge * rates[key] / total_rate)
        running += parts[key]
    parts[APPORTIONED[-1]] = _money(charge) - running
    return parts


def split_bill(
    *,
    energy_charge,
    component_rates,
    adjustments=None,   # {"FCA": x, "QTA": y} as printed on the bill
    taxes=None,         # {"GST": x, "Income tax": y, ...} as printed
    surcharge=0,        # circular-debt / financing surcharge as printed
    unmapped=None,      # {"line name": amount} we could not classify
    fpa_group=0,        # FPA + GST on FPA + duty on FPA (already inside the above)
    amount_payable,
) -> dict:
    """Return the bucket split and check it against the amount payable.

    ROUNDING: IESCO bills round two sub-totals UP to the next rupee: the
    current bill, and the FPA group (FPA with its GST and duty). The payable
    amount is the sum of those two. Inferred from one bill (15,334.42 -> 15,335
    and 316.67 -> 317); the Rs1 tolerance stays as a safety margin.
    """
    buckets = apportion_energy_charge(energy_charge, component_rates)
    buckets["adjustments"] = _money(sum((_d(v) for v in (adjustments or {}).values()), Decimal("0")))
    buckets["taxes"] = _money(sum((_d(v) for v in (taxes or {}).values()), Decimal("0")))
    buckets["surcharge"] = _money(_d(surcharge))
    buckets["unmapped"] = _money(sum((_d(v) for v in (unmapped or {}).values()), Decimal("0")))

    total = sum(buckets.values(), Decimal("0"))
    fpa = _money(_d(fpa_group))
    expected_payable = _ceil_rupee(total - fpa) + _ceil_rupee(fpa)
    rounding = expected_payable - total  # what the bill rounded up
    gap = abs(expected_payable - _d(amount_payable))
    if gap > TOLERANCE:
        # Refuse to show a split that does not add up; the UI asks the user
        # to recheck an entry instead of displaying a wrong breakdown.
        raise ReconcileError(
            f"split total {total} (expected payable {expected_payable}) differs from "
            f"amount payable {amount_payable} by {gap}"
        )
    return {"buckets": buckets, "total": total, "rounding": rounding, "gap": gap}
