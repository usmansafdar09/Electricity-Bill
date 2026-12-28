"""Watch the published sources (IESCO and NEPRA) for changes.

Two kinds of watcher, both driven by sources.json:

* tariff_page  - a page that holds the tariff table itself (IESCO's tariff guide).
  We check that every slab rate in OUR csv is still printed on the page, and we
  fingerprint the tariff lines so any edit is noticed, even to a row we do not use.
* news         - a page that lists new notifications (NEPRA's news page). We keep a
  list of items already seen and report each NEW item that matches a keyword.

The first run only records a baseline, so turning the watchdog on never floods you
with alerts about things that were already published.

A source that cannot be reached is reported only after several runs in a row,
so one bad night on the regulator's server does not raise a false alarm.
"""
from __future__ import annotations

import csv
import difflib
import hashlib
import json
import re
from html.parser import HTMLParser
from pathlib import Path

from .common import DEFAULT_UA, ROOT, Finding, FetchError, fetch

_BLOCK = {"p", "div", "br", "li", "ul", "ol", "tr", "table", "thead", "tbody", "section", "article",
          "header", "footer", "nav", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "form", "main", "aside"}
_SKIP = {"script", "style", "noscript", "template"}
_CELL = "\x1f"


class _Text(HTMLParser):
    """Turn HTML into lines of text; table cells in one row end up joined by ' | '."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.skip = 0
        self.cell = 0  # how many <td>/<th> are open right now
        self.row = False  # inside a <tr>

    def _break(self, tag):
        # Inside a table cell a <p>, <div>, <br> or <li> must NOT split the row:
        # CMS and Word-pasted tables often wrap every cell's text in <p>, which would
        # otherwise put the slab label and its rate on different lines.
        if self.cell and tag not in ("tr", "table", "thead", "tbody"):
            self.out.append(" ")
        else:
            self.out.append("\n")

    def handle_starttag(self, tag, attrs):
        if tag in _SKIP:
            self.skip += 1
        elif tag == "tr":
            self.row = True
            self.out.append("\n")
        elif tag in ("td", "th"):
            self.cell += 1
            self.out.append(_CELL)
        elif tag in _BLOCK:
            self._break(tag)

    def handle_endtag(self, tag):
        if tag in _SKIP:
            self.skip = max(0, self.skip - 1)
        elif tag in ("td", "th"):
            self.cell = max(0, self.cell - 1)
        elif tag == "tr":
            self.cell = 0  # a row always ends the line, even if a cell was left unclosed
            self.row = False
            self.out.append("\n")
        elif tag in _BLOCK:
            self._break(tag)

    def handle_data(self, data):
        if self.skip:
            return
        # Line breaks in the HTML source are not line breaks on the page. Inside a table they would
        # put each cell of a row on its own line, so no row would hold both a slab and its rate.
        if self.cell or (self.row and not data.strip()):
            data = re.sub(r"\s+", " ", data)
        self.out.append(data)


def html_lines(html: str) -> list[str]:
    """Readable text lines from an HTML page (scripts and styles removed)."""
    p = _Text()
    p.feed(html)
    lines = []
    for raw in "".join(p.out).split("\n"):
        line = re.sub(r"\s+", " ", raw.replace(_CELL, " | ")).strip(" |")
        if line:
            lines.append(line)
    return lines


def _h(text: str, n: int = 12) -> str:
    return hashlib.sha1(re.sub(r"\s+", " ", text.strip().lower()).encode()).hexdigest()[:n]


# ---------------------------------------------------------------------------
# tariff page
# ---------------------------------------------------------------------------
_TARIFF_WORDS = re.compile(
    r"units|kw|protected|life ?line|time of use|tou|peak|pre-?paid|commercial|residential|a-1|a-2|sanctioned", re.I
)
_MONEY = re.compile(r"\b\d{1,3}(?:,\d{3})*\.\d{2}\b")
_SRO = re.compile(r"S\.?\s?R\.?\s?O\.?\s*(?:No\.?)?\s*\d+\s*\(\s*I\s*\)\s*/\s*\d{4}[^\n|]{0,40}", re.I)


def tariff_lines(lines: list[str]) -> list[str]:
    """The lines that look like tariff table rows (a rate plus a slab or category word)."""
    return [l for l in lines if _MONEY.search(l) and _TARIFF_WORDS.search(l)]


def csv_rates(path: Path) -> list[tuple[str, str]]:
    """(label, rate as 2-decimal text) for every variable rate in our tariff csv."""
    out = []
    with open(path, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            for col, kind in (("variable_rs_per_kwh_regular_or_offpeak", "rate"), ("variable_rs_per_kwh_peak", "peak rate")):
                v = (r.get(col) or "").strip()
                if v:
                    out.append((f'{r["category"]}, {r["slab"]}, {r["consumer_type"]} ({kind})', f"{float(v):.2f}"))
    return out


def check_tariff_page(src: dict, lines: list[str], state: dict, root: Path = ROOT) -> tuple[list[Finding], dict]:
    sid = src["id"]
    findings: list[Finding] = []
    rows = tariff_lines(lines)
    page_text = "\n".join(lines)
    sro = _SRO.search(page_text)
    header = sro.group(0).strip() if sro else None
    new = {"rows": rows, "header": header, "baselined": True}

    on_page = {m.replace(",", "") for m in _MONEY.findall(page_text)}
    if not rows:
        # Say what the checker saw, so the next step is obvious without re-running anything.
        seen = (f"The checker read {len(lines)} text line(s) from the page and found {len(on_page)} distinct "
                f"rate-like number(s). First lines: " + " / ".join(l[:60] for l in lines[:4]))[:600]
        findings.append(Finding(
            f"src-{sid}-structure", "warn", f"{src.get('name', sid)}: no tariff table found",
            "The page loaded but no tariff rows were recognised. The page may have been redesigned, or the guide moved.\n" + seen,
            f"Open {src['url']} and check where the tariff guide is now. Then update watchdog/sources.json if needed.",
            auto_close=True,
        ))
        if len(on_page) < 5:
            return findings, {**state, **new, "rows": state.get("rows", []), "header": state.get("header")}
        # The rates are printed but not in rows we can read: still check ours against them,
        # but keep the last good rows so the change detector is not reset.
        new = {**new, "rows": state.get("rows", []), "header": state.get("header")}

    # 1. Is every rate we ship still printed on the page?
    missing = [(label, rate) for label, rate in csv_rates(root / src["csv"]) if rate not in on_page]
    if missing:
        shown = "\n".join(f"- {label}: Rs {rate}" for label, rate in missing[:12])
        more = f"\n- ... and {len(missing) - 12} more" if len(missing) > 12 else ""
        findings.append(Finding(
            f"src-{sid}-rates", "warn", f"{src.get('name', sid)}: rates in our data are no longer on the page",
            f"{len(missing)} rate(s) from {src['csv']} are not printed on the page any more:\n{shown}{more}",
            "Rates may have changed. Download the new guide into data/raw/, update the reference csv and "
            "source_document.csv, run `npm run data`, run the tests, then bump the cache version in app/public/sw.js.",
            auto_close=True,
        ))

    # 2. Did anything in the tariff rows change since the last run?
    if rows and state.get("baselined"):
        old = state.get("rows", [])
        # An empty old list means the table could not be read last time: treat this run as the baseline.
        if old and _h("\n".join(old)) != _h("\n".join(rows)):
            diff = [d for d in difflib.unified_diff(old, rows, lineterm="", n=0) if d[:1] in "+-" and d[:3] not in ("+++", "---")]
            findings.append(Finding(
                f"src-{sid}-changed", "warn", f"{src.get('name', sid)}: tariff table changed",
                "Changed rows (- was, + now):\n" + "\n".join(diff[:30]) + ("\n..." if len(diff) > 30 else ""),
                "Compare with data/reference/iesco_retail_tariff_*.csv and update it if a rate we use changed.",
            ))
        if header and state.get("header") and _h(header) != _h(state["header"]):
            findings.append(Finding(
                f"src-{sid}-sro", "warn", f"{src.get('name', sid)}: a new notification heading appeared",
                f"Heading was: {state['header']}\nHeading now: {header}",
                "A new S.R.O. usually means a new tariff period. Download it and review the rates.",
            ))
    return findings, new


# ---------------------------------------------------------------------------
# news page
# ---------------------------------------------------------------------------
# How many past items to remember. Everything on the page now is always kept, however many there
# are: forgetting an item that is still listed would report it as new again on the next run.
NEWS_MEMORY = 3000
# Raise this when html_lines splits pages differently. Items then read differently, so the next run
# records a fresh baseline instead of reporting the whole page as new.
READER = 2

def check_news(src: dict, lines: list[str], state: dict) -> tuple[list[Finding], dict]:
    sid = src["id"]
    kws = [k.lower() for k in src.get("keywords", [])]
    items = {}
    for l in lines:
        if 25 <= len(l) <= 1500 and any(k in l.lower() for k in kws):  # NEPRA titles can be very long
            items.setdefault(_h(l), l)

    seen: list[str] = list(state.get("seen", []))
    findings: list[Finding] = []
    if state.get("baselined") and state.get("reader") == READER:
        fresh = [(h, l) for h, l in items.items() if h not in seen]
        if fresh:
            important, minor = [], []
            for _, l in fresh:
                sev, hint = "info", ""
                for rule in src.get("classify", []):
                    if re.search(rule["pattern"], l, re.I):
                        sev, hint = rule["severity"], rule.get("hint", "")
                        break
                (important if sev != "info" else minor).append((l, hint))
            if important:
                lines_txt = "\n".join(f"- {l[:300]}" for l, _ in important[:15])
                hints = "; ".join(dict.fromkeys(h for _, h in important if h))
                findings.append(Finding(
                    f"src-{sid}-new-{_h(lines_txt, 8)}", "warn",
                    f"{src.get('name', sid)}: {len(important)} new item(s) that may affect our rates",
                    f"New on {src['url']}:\n{lines_txt}",
                    hints or "Read the new item. If it changes a rate or a rule we use, update the data and the tests.",
                ))
            if minor:
                findings.append(Finding(
                    f"src-{sid}-minor-{_h(''.join(l for l, _ in minor), 8)}", "info",
                    f"{src.get('name', sid)}: {len(minor)} other new item(s)",
                    "\n".join(f"- {l[:200]}" for l, _ in minor[:15]),
                ))
        if seen and not items:
            findings.append(Finding(
                f"src-{sid}-structure", "warn", f"{src.get('name', sid)}: no recognisable items on the page",
                "Items were found on earlier runs but none now. The page may have been redesigned.",
                f"Open {src['url']} and check it. Update watchdog/sources.json if needed.", auto_close=True,
            ))
    merged = [h for h in seen if h not in items] + list(items)
    return findings, {"baselined": True, "reader": READER, "seen": merged[-max(NEWS_MEMORY, len(items)):]}


# ---------------------------------------------------------------------------
# driver
# ---------------------------------------------------------------------------
def load_config(path: Path | None = None) -> dict:
    return json.loads((path or ROOT / "watchdog" / "sources.json").read_text(encoding="utf-8"))


def check_sources(config: dict, state: dict, root: Path = ROOT, fetcher=fetch) -> tuple[list[Finding], dict, list[str]]:
    """Run every watcher. Returns (findings, new_state, keys that can auto-close)."""
    findings: list[Finding] = []
    new_state: dict = {}
    checked: list[str] = []
    max_fail = int(config.get("max_fail_runs", 3))
    ua = config.get("user_agent", DEFAULT_UA)
    for src in config["sources"]:
        sid = src["id"]
        prev = state.get(sid, {})
        unreachable_key = f"src-{sid}-unreachable"
        checked.append(unreachable_key)
        try:
            _, html = fetcher(src["url"], ua=ua)
        except FetchError as e:
            fails = int(prev.get("fails", 0)) + 1
            new_state[sid] = {**prev, "fails": fails}
            if fails >= max_fail:
                findings.append(Finding(
                    unreachable_key, "warn", f"{src.get('name', sid)}: unreachable for {fails} runs in a row",
                    f"{src['url']} could not be fetched ({e}).",
                    "Open the page in a browser. If it moved, update watchdog/sources.json. Until then we are blind to changes there.",
                    auto_close=True,
                ))
            continue
        lines = html_lines(html)
        if src["type"] == "tariff_page":
            f, st = check_tariff_page(src, lines, prev, root)
            checked += [f"src-{sid}-rates", f"src-{sid}-structure"]
        elif src["type"] == "news":
            f, st = check_news(src, lines, prev)
            checked.append(f"src-{sid}-structure")
        else:
            raise ValueError(f"unknown source type {src['type']!r}")
        findings += f
        new_state[sid] = {**st, "fails": 0}
    return findings, new_state, checked
