"""Load NEPRA component rates and map them to the three bill buckets.

WHY: the bill prints one slab rate. To show capacity / energy / delivery we
apportion it by the regulator's published cost shares. NEPRA publishes these
as an AVERAGE over all consumers, so applying them to every slab is a
modelling assumption and the UI must say so.

Mapping (NEPRA component -> bucket):
  capacity                           -> capacity
  energy_fuel_and_variable_om        -> energy
  transmission_and_market_operation  -> delivery
  distribution_margin_net            -> delivery
"""
import csv
from datetime import date
from decimal import Decimal

_BUCKET = {
    "capacity": "capacity",
    "energy_fuel_and_variable_om": "energy",
    "transmission_and_market_operation": "delivery",
    "distribution_margin_net": "delivery",
}


def load_component_rates(path, disco, as_of: date, category="average_all_consumers"):
    """Return {"capacity","energy","delivery"} per-unit rates valid on as_of."""
    rates = {"capacity": Decimal("0"), "energy": Decimal("0"), "delivery": Decimal("0")}
    found = set()
    with open(path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            if row["disco"] != disco or row["tariff_category"] != category:
                continue
            if not (date.fromisoformat(row["period_start"]) <= as_of <= date.fromisoformat(row["period_end"])):
                continue
            comp = row["component"]
            if comp not in _BUCKET:
                continue  # unknown component: ignore rather than guess a bucket
            rates[_BUCKET[comp]] += Decimal(row["rate_per_unit"])
            found.add(comp)
    missing = set(_BUCKET) - found
    if missing:
        # Refuse rather than split on partial data.
        raise LookupError(f"missing components for {disco} on {as_of}: {sorted(missing)}")
    return rates
