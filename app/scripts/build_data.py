"""Turn the reference CSVs into one JSON file the browser app loads.

WHY: the app has no backend, so rates must ship as a static file. Each rate
keeps its source_document id so the UI can show where a number came from.
Run from the app folder:  python3 scripts/build_data.py
"""
import csv
import json
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REF = ROOT / "data" / "reference"
OUT = Path(__file__).resolve().parents[1] / "public" / "data.json"

# NEPRA component -> bill bucket (same mapping as engine/components.py).
BUCKET = {
    "capacity": "capacity",
    "energy_fuel_and_variable_om": "energy",
    "transmission_and_market_operation": "delivery",
    "distribution_margin_net": "delivery",
}


def rows(name):
    with open(REF / name, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


components = []
for r in rows("tariff_component_iesco_cy2026.csv"):
    if r["component"] not in BUCKET:
        continue
    components.append({
        "disco": r["disco"],
        "category": r["tariff_category"],
        "from": r["period_start"],
        "to": r["period_end"],
        "bucket": BUCKET[r["component"]],
        "rate": r["rate_per_unit"],  # kept as text: no float noise
        "source": r["source_document_id"],
        "page": r["page"],
    })

# Retail slab rates from the IESCO tariff guide (source id 1 in source_document).
tariff = []
for r in rows("iesco_retail_tariff_2026-02.csv"):
    if not r["variable_rs_per_kwh_regular_or_offpeak"]:
        continue
    tariff.append({
        "category": r["category"],
        "slab": r["slab"],
        "consumerType": r["consumer_type"],
        "rate": r["variable_rs_per_kwh_regular_or_offpeak"],
        # Time-of-use rows also carry the peak rate and the fixed charge per kW per month.
        "peak": r["variable_rs_per_kwh_peak"],
        "fixedPerKw": r["fixed_charge_rs_per_kw_month"],
        # "Feb 2026" -> first day of that month; the guide applies from then.
        "from": datetime.strptime(r["effective_note"], "%b %Y").strftime("%Y-%m-01"),
        "source": "1",  # IESCO tariff guide = source_document id 1
        "page": r["source_page"],
    })

# Peak window by season (see tou_peak_hours.csv for the source and its caveat).
peak_hours = [
    {"season": r["season"].lower(), "months": r["months"], "start": r["peak_start"], "end": r["peak_end"],
     "source": r["source_document_id"], "caveat": r["caveat"]}
    for r in rows("tou_peak_hours.csv")
]

sources = {
    r["id"]: {"publisher": r["publisher"], "title": r["title"], "url": r["url"], "retrieved": r["retrieved_on"]}
    for r in rows("source_document.csv")
}

OUT.write_text(json.dumps({"components": components, "tariff": tariff, "peakHours": peak_hours, "sources": sources}, indent=1))
print(f"wrote {OUT} ({len(components)} component rows, {len(tariff)} tariff rows, {len(peak_hours)} peak windows, {len(sources)} sources)")
