"""Health checks on our own data: is it present, current, in step and sane?

These run without a browser or the network, in a second or two, on every push
and on every scheduled run. Each check has a stable key so an alert can close
itself when the problem is fixed.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from datetime import date
from decimal import Decimal
from pathlib import Path

from .common import ROOT, Finding, today as _today

DEFAULTS = {
    "warn_days_before_rates_expire": 45,   # tell us this long before the NEPRA year ends
    "tariff_stale_days": 400,              # tariffs are rebased about yearly, so look when a year is well past
    "days_rates_may_be_carried": 180,      # the app carries the last NEPRA rates forward; after this, alarm
}

# Keys this module can close again when the problem goes away.
HEALTH_KEYS = [
    "health-data-json", "health-build-data", "health-data-sync", "health-rates-expired",
    "health-rates-expiring", "health-tariff-stale", "health-rate-sanity", "health-engine-smoke",
]


def _load(root: Path) -> dict:
    return json.loads((root / "app" / "public" / "data.json").read_text(encoding="utf-8"))


def check_health(root: Path = ROOT, today: date | None = None, cfg: dict | None = None) -> tuple[list[Finding], list[str]]:
    cfg = {**DEFAULTS, **(cfg or {})}
    today = today or _today()
    out: list[Finding] = []

    # 1. data.json is there and has every section.
    try:
        data = _load(root)
        for k in ("components", "tariff", "peakHours", "sources"):
            if not data.get(k):
                raise ValueError(f"section '{k}' is missing or empty")
    except Exception as e:  # noqa: BLE001
        out.append(Finding("health-data-json", "critical", "app/public/data.json is missing or broken", str(e),
                           "Run `npm run data` in the app folder and commit the result.", auto_close=True))
        return out, HEALTH_KEYS  # nothing else can be checked without it

    # 2. data.json matches what the CSVs would build today.
    out += _check_in_sync(root, data)

    # 3 and 4. Rates cover today, and the retail tariff is not too old.
    out += check_rates_window(data, today, cfg)
    out += check_tariff_age(data, today, cfg)

    # 5. The numbers make sense, and the engine can use them end to end.
    out += _check_sanity_and_engine(root, data)
    return out, HEALTH_KEYS


def check_rates_window(data: dict, today: date, cfg: dict) -> list[Finding]:
    """NEPRA component rates should cover today; warn well before they run out.

    After they end, the app carries the newest ones forward and says so, which is a warning for a
    while and critical if no new rates have been added after several months.
    """
    out: list[Finding] = []
    comps = [c for c in data["components"] if c["disco"] == "IESCO" and c["category"] == "average_all_consumers"]
    covering = [c for c in comps if c["from"] <= today.isoformat() <= c["to"]]
    cov = {c["bucket"] for c in covering}
    need = {"capacity", "energy", "delivery"}
    if cov != need:
        newest = max((c["to"] for c in comps), default="never")
        complete = {c["bucket"] for c in comps if c["to"] == newest} == need
        carried = (today - date.fromisoformat(newest)).days if complete else 0
        if 0 < carried <= int(cfg["days_rates_may_be_carried"]):
            out.append(Finding(
                "health-rates-expiring", "warn", f"NEPRA component rates ended on {newest}; the app is carrying them forward",
                f"No rates newer than {newest} are loaded. The app estimates later bills with those, and says so on screen.",
                "When NEPRA publishes IESCO's new determination, add its rows to the component csv with source and "
                "page, run `npm run data`, run the tests and ship.", auto_close=True))
            return out
        out.append(Finding(
            "health-rates-expired", "critical", f"No NEPRA component rates cover today ({today})",
            f"Rates cover up to {newest}. Buckets covered today: {sorted(cov) or 'none'}.",
            "Add the new NEPRA determination rows to data/reference/tariff_component_iesco_*.csv, run `npm run data`, "
            "run the tests and ship.", auto_close=True))
        return out
    last = min(c["to"] for c in covering)
    left = (date.fromisoformat(last) - today).days
    if left <= int(cfg["warn_days_before_rates_expire"]):
        out.append(Finding(
            "health-rates-expiring", "warn", f"NEPRA component rates run out in {left} day(s) ({last})",
            f"After {last} the app carries these rates forward, and says so on screen, until new rates are added.",
            "Find NEPRA's next IESCO determination or rebasing decision, add its rows to the component csv with "
            "source and page, run `npm run data`, run the tests and ship before that date.", auto_close=True))
    return out


def check_tariff_age(data: dict, today: date, cfg: dict) -> list[Finding]:
    """The retail tariff guide is reissued when rates are rebased; flag an old one."""
    froms = [t["from"] for t in data["tariff"]]
    if not froms:
        return []
    age = (today - date.fromisoformat(max(froms))).days
    if age <= int(cfg["tariff_stale_days"]):
        return []
    return [Finding(
        "health-tariff-stale", "warn", f"Retail tariff in use is {age} days old (guide dated {max(froms)})",
        f"Tariff guides are usually reissued when rates are rebased. The newest rate we hold is from {max(froms)}.",
        "Check IESCO's tariff guide page for a newer SRO. If there is none, close this alert after noting the "
        "check in IMPROVEMENTS.md.", auto_close=True)]


def _check_in_sync(root: Path, shipped: dict) -> list[Finding]:
    """Rebuild data.json from the CSVs in a scratch folder and compare."""
    script = root / "app" / "scripts" / "build_data.py"
    ref = root / "data" / "reference"
    if not script.exists() or not ref.exists():
        return [Finding("health-build-data", "critical", "build_data.py or data/reference is missing", "",
                        "Restore them from git.", auto_close=True)]
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        (t / "app" / "scripts").mkdir(parents=True)
        (t / "app" / "public").mkdir(parents=True)
        shutil.copy(script, t / "app" / "scripts" / "build_data.py")
        shutil.copytree(ref, t / "data" / "reference")
        r = subprocess.run([sys.executable, str(t / "app" / "scripts" / "build_data.py")],
                           capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            return [Finding("health-build-data", "critical", "The data build fails on the current CSV files",
                            (r.stderr or r.stdout)[-600:], "Fix the row named in the error, then run `npm run data`.",
                            auto_close=True)]
        built = json.loads((t / "app" / "public" / "data.json").read_text(encoding="utf-8"))
    if built != shipped:
        return [Finding("health-data-sync", "warn", "app/public/data.json is out of step with data/reference/*.csv",
                        "Rebuilding from the CSV files gives different content than the committed data.json. "
                        "Users would see old rates.", "Run `npm run data` in the app folder and commit data.json.",
                        auto_close=True)]
    return []


def _check_sanity_and_engine(root: Path, data: dict) -> list[Finding]:
    out: list[Finding] = []
    comps = [c for c in data["components"] if c["disco"] == "IESCO"]
    rates: dict[str, Decimal] = {}
    for c in comps:
        rates[c["bucket"]] = rates.get(c["bucket"], Decimal(0)) + Decimal(c["rate"])
    total = sum(rates.values())
    problems = []
    if any(v <= 0 for v in rates.values()):
        problems.append("a component rate is zero or negative")
    if not (Decimal(10) <= total <= Decimal(60)):
        problems.append(f"the rates add up to Rs {total}/unit, outside the plausible range of 10 to 60")
    slabs = [Decimal(t["rate"]) for t in data["tariff"] if t["category"] == "A-1 Residential" and t["consumerType"] == "Un-protected"]
    if slabs and slabs != sorted(slabs):
        problems.append("unprotected residential slab rates do not rise with the slab")
    if problems:
        out.append(Finding("health-rate-sanity", "critical", "Rates in data.json fail a sanity check",
                           "; ".join(problems), "Check the CSV rows against the source document.", auto_close=True))
        return out

    # Run the Python reference engine with the shipped rates on a known bill.
    sys.path.insert(0, str(root / "engine"))
    try:
        from split import split_bill  # type: ignore
        res = split_bill(
            energy_charge="10033", component_rates={k: str(v) for k, v in rates.items()},
            adjustments={"fpa": "266.67", "qta": "1262.16"},
            taxes={"duty": "169", "gst": "2334", "gst_fpa": "46", "duty_fpa": "4", "tv": "35"},
            surcharge="1501.26", fpa_group="316.67", amount_payable="15652",
        )
        if sum(res["buckets"].values()) != Decimal("15651.09"):
            raise AssertionError(f"buckets add up to {sum(res['buckets'].values())}, expected 15651.09")
    except Exception as e:  # noqa: BLE001 - any failure here means the engine cannot be trusted
        out.append(Finding("health-engine-smoke", "critical", "The split engine fails on a known bill",
                           f"{type(e).__name__}: {e}", "Run the Python and app tests; the engine or its data changed.",
                           auto_close=True))
    finally:
        if str(root / "engine") in sys.path:
            sys.path.remove(str(root / "engine"))
    return out
