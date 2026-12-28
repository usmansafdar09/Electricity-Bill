"""Tests for the watchdog. Run from the project root:

    python -m unittest discover -s tests

No real network: pages come from small in-memory fixtures or a throwaway local server.
"""
import functools
import http.server
import json
import sys
import tempfile
import threading
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from watchdog import health, notify, smoke, sources  # noqa: E402
from watchdog.common import FetchError, Finding  # noqa: E402

CFG = health.DEFAULTS


def tariff_html(rates=None, header="S.R.O No. 279 (I)/2026, February, 2026"):
    """A page shaped like the tariff guide, built from OUR csv so it matches it."""
    rows = []
    for label, rate in sources.csv_rates(ROOT / "data/reference/iesco_retail_tariff_2026-02.csv"):
        rows.append(f"<tr><td>{label.split(' (')[0]}</td><td>units protected</td><td>{(rates or {}).get(label, rate)}</td></tr>")
    return f"<html><body><h2>{header}</h2><p>Latest news: nothing about rates</p><table>{''.join(rows)}</table></body></html>"


TARIFF_SRC = {"id": "t", "name": "Tariff", "type": "tariff_page", "url": "http://x/t",
              "csv": "data/reference/iesco_retail_tariff_2026-02.csv"}


def run_tariff(html, state):
    return sources.check_tariff_page(TARIFF_SRC, sources.html_lines(html), state, ROOT)


class HtmlTests(unittest.TestCase):
    def test_table_cells_join_on_one_line_and_scripts_are_dropped(self):
        lines = sources.html_lines("<script>var a=1</script><table><tr><td>1-100 units</td><td>22.44</td></tr></table><p>Hi</p>")
        self.assertEqual(lines, ["1-100 units | 22.44", "Hi"])

    def test_paragraphs_breaks_and_divs_inside_cells_do_not_split_the_row(self):
        # Word-pasted and CMS tables wrap each cell's text in <p>; the row must stay on one line.
        html = ("<table><tr><td><p>i</p></td><td><p>Up to 50 Units</p><br><p>- Life Line</p></td>"
                "<td><div><span>3.95</span></div></td></tr>"
                "<tr><td><ul><li>ii</li></ul></td><td><p>01 - 100 Units - Life Line</p></td><td><p>7.74</p></td></tr></table><p>After</p>")
        self.assertEqual(sources.html_lines(html),
                         ["i | Up to 50 Units - Life Line | 3.95", "ii | 01 - 100 Units - Life Line | 7.74", "After"])
        self.assertEqual(len(sources.tariff_lines(sources.html_lines(html))), 2)

    def test_unclosed_cell_does_not_swallow_the_next_row(self):
        lines = sources.html_lines("<table><tr><td><p>1-100 units<td>22.44</tr><tr><td>101-200 units<td>26.00</tr></table>")
        self.assertEqual(lines, ["1-100 units | 22.44", "101-200 units | 26.00"])


    def test_source_line_breaks_inside_a_table_do_not_split_a_row(self):
        # IESCO's tariff page puts every <td> on its own line of the HTML source.
        html = ('<table>\n<tr>\n<td>v</td>\n<td>1- 100 Units</td>\n<td>-</td>\n<td width="124">\n22.44\n</td>\n</tr>\n'
                "</table>\n<p>After</p>")
        self.assertEqual(sources.html_lines(html), ["v | 1- 100 Units | - | 22.44", "After"])


class TariffPageTests(unittest.TestCase):
    def test_first_run_is_a_quiet_baseline(self):
        f, st = run_tariff(tariff_html(), {})
        self.assertEqual(f, [])
        self.assertTrue(st["baselined"])

    def test_unchanged_page_stays_quiet(self):
        _, st = run_tariff(tariff_html(), {})
        f, _ = run_tariff(tariff_html(), st)
        self.assertEqual(f, [])

    def test_a_changed_rate_is_reported_twice_over(self):
        label, rate = sources.csv_rates(ROOT / "data/reference/iesco_retail_tariff_2026-02.csv")[4]
        _, st = run_tariff(tariff_html(), {})
        f, _ = run_tariff(tariff_html({label: "99.99"}), st)
        keys = {x.key for x in f}
        self.assertIn("src-t-rates", keys)     # a rate we ship is no longer printed
        self.assertIn("src-t-changed", keys)   # and the table differs from last time
        self.assertIn(rate, [x for x in f if x.key == "src-t-rates"][0].detail)

    def test_new_notification_heading_is_reported(self):
        _, st = run_tariff(tariff_html(), {})
        f, _ = run_tariff(tariff_html(header="S.R.O No. 612 (I)/2026, July, 2026"), st)
        self.assertIn("src-t-sro", {x.key for x in f})

    def test_paragraph_wrapped_cells_are_read_like_plain_ones(self):
        html = tariff_html().replace("<td>", "<td><p>").replace("</td>", "</p></td>")
        f, st = run_tariff(html, {})
        self.assertEqual(f, [])
        self.assertTrue(st["rows"])

    def test_first_readable_run_after_unreadable_ones_is_a_baseline_not_a_change(self):
        f, st = run_tariff("<html><body>Page moved</body></html>", {})
        self.assertEqual(st["rows"], [])
        f, st = run_tariff(tariff_html(), st)
        self.assertEqual(f, [])
        self.assertTrue(st["rows"])

    def test_rates_still_checked_when_rows_cannot_be_read(self):
        # Every cell on its own line (no table): no rows, but the rates are on the page.
        rates = [r for _, r in sources.csv_rates(ROOT / "data/reference/iesco_retail_tariff_2026-02.csv")]
        _, st = run_tariff(tariff_html(), {})
        flat = "<html><body>" + "".join(f"<div>{r}</div>" for r in rates) + "</body></html>"
        f, st2 = run_tariff(flat, st)
        self.assertEqual([x.key for x in f], ["src-t-structure"])      # structure only: all rates present
        self.assertIn("rate-like number", f[0].detail)                  # says what it saw
        self.assertEqual(st2["rows"], st["rows"])                       # last good rows kept
        changed = flat.replace(f"<div>{rates[4]}</div>", "<div>99.99</div>")
        f, _ = run_tariff(changed, st)
        self.assertIn("src-t-rates", {x.key for x in f})                # a changed rate is still caught

    def test_no_table_is_reported_and_state_is_kept(self):
        _, st = run_tariff(tariff_html(), {})
        f, st2 = run_tariff("<html><body>Page moved</body></html>", st)
        self.assertEqual([x.key for x in f], ["src-t-structure"])
        self.assertEqual(st2["rows"], st["rows"])


NEWS_SRC = {"id": "n", "name": "News", "type": "news", "url": "http://x/n",
            "keywords": ["IESCO", "fuel charges"],
            "classify": [{"pattern": "IESCO", "severity": "warn", "hint": "read it"},
                         {"pattern": "fuel charges", "severity": "info", "hint": ""}]}


def news(items):
    return sources.html_lines("<ul>" + "".join(f"<li>{i}</li>" for i in items) + "</ul>")


class NewsTests(unittest.TestCase):
    OLD = ["Hearing regarding fuel charges adjustment for the month of October 2026"]

    def test_baseline_then_only_new_items_alert(self):
        f, st = sources.check_news(NEWS_SRC, news(self.OLD), {})
        self.assertEqual(f, [])
        f, st = sources.check_news(NEWS_SRC, news(self.OLD), st)
        self.assertEqual(f, [])
        f, st = sources.check_news(NEWS_SRC, news(self.OLD + ["Decision on IESCO revised rebasing for FY 2026-27 notified"]), st)
        self.assertEqual([x.severity for x in f], ["warn"])
        self.assertIn("IESCO", f[0].detail)
        f, _ = sources.check_news(NEWS_SRC, news(self.OLD + ["Decision on IESCO revised rebasing for FY 2026-27 notified"]), st)
        self.assertEqual(f, [])  # already reported

    def test_routine_adjustment_is_info_only(self):
        _, st = sources.check_news(NEWS_SRC, news(self.OLD), {})
        f, _ = sources.check_news(NEWS_SRC, news(self.OLD + ["Decision on fuel charges adjustment for November 2026 notified"]), st)
        self.assertEqual([x.severity for x in f], ["info"])

    def test_page_going_empty_is_flagged(self):
        _, st = sources.check_news(NEWS_SRC, news(self.OLD), {})
        f, _ = sources.check_news(NEWS_SRC, sources.html_lines("<p>Maintenance</p>"), st)
        self.assertEqual([x.key for x in f], ["src-n-structure"])


    def test_a_long_page_is_not_reported_again_and_again(self):
        items = [f"Decision on IESCO tariff petition number {i} of the year" for i in range(1200)]
        _, st = sources.check_news(NEWS_SRC, news(items), {})
        for _run in range(3):
            f, st = sources.check_news(NEWS_SRC, news(items), st)
            self.assertEqual(f, [])

    def test_memory_from_the_old_reader_is_a_quiet_new_baseline(self):
        f, st = sources.check_news(NEWS_SRC, news(self.OLD), {"baselined": True, "seen": ["abc"]})
        self.assertEqual(f, [])
        self.assertEqual(st["reader"], sources.READER)


class DriverTests(unittest.TestCase):
    CONFIG = {"max_fail_runs": 3, "sources": [NEWS_SRC]}

    def test_unreachable_only_alerts_after_repeated_failures(self):
        def down(url, ua=None):
            raise FetchError("timeout")
        state = {}
        for run in (1, 2, 3):
            f, state, _ = sources.check_sources(self.CONFIG, state, ROOT, fetcher=down)
            self.assertEqual(len(f), 1 if run == 3 else 0)
        # a good fetch resets the counter
        ok = lambda url, ua=None: (200, "<ul><li>fuel charges adjustment for October 2026 hearing</li></ul>")  # noqa: E731
        f, state, _ = sources.check_sources(self.CONFIG, state, ROOT, fetcher=ok)
        self.assertEqual(state["n"]["fails"], 0)
        self.assertEqual(f, [])


class HealthTests(unittest.TestCase):
    DATA = {
        "components": [{"disco": "IESCO", "category": "average_all_consumers", "from": "2026-01-01", "to": "2026-12-31", "bucket": b, "rate": "1"}
                       for b in ("capacity", "energy", "delivery")],
        "tariff": [{"from": "2026-02-01"}],
    }

    def keys(self, fs):
        return [f.key for f in fs]

    def test_rates_fine_midyear(self):
        self.assertEqual(health.check_rates_window(self.DATA, date(2026, 6, 1), CFG), [])

    def test_rates_expiring_warns_ahead(self):
        f = health.check_rates_window(self.DATA, date(2026, 12, 16), CFG)
        self.assertEqual(self.keys(f), ["health-rates-expiring"])
        self.assertEqual(f[0].severity, "warn")

    def test_rates_carried_forward_is_a_warning(self):
        f = health.check_rates_window(self.DATA, date(2027, 1, 2), CFG)
        self.assertEqual(self.keys(f), ["health-rates-expiring"])
        self.assertEqual(f[0].severity, "warn")

    def test_rates_carried_too_long_or_never_covering_is_critical(self):
        for day in (date(2027, 7, 15), date(2025, 6, 1)):
            f = health.check_rates_window(self.DATA, day, CFG)
            self.assertEqual(self.keys(f), ["health-rates-expired"])
            self.assertEqual(f[0].severity, "critical")

    def test_tariff_age(self):
        self.assertEqual(health.check_tariff_age(self.DATA, date(2026, 6, 1), CFG), [])
        self.assertEqual(self.keys(health.check_tariff_age(self.DATA, date(2027, 4, 1), CFG)), ["health-tariff-stale"])

    def test_shipped_data_builds_in_sync_and_engine_works(self):
        """The real repo data must be in step with the CSVs and run through the engine."""
        findings, _ = health.check_health(ROOT, today=date(2026, 6, 1))
        self.assertEqual([f.key for f in findings if f.severity == "critical"], [])
        self.assertNotIn("health-data-sync", [f.key for f in findings])


class NotifyTests(unittest.TestCase):
    def setUp(self):
        self.calls, self.open = [], []

    def runner(self, args):
        self.calls.append(args)
        if args[:2] == ["issue", "list"]:
            return json.dumps(self.open)
        if args[:2] == ["issue", "create"]:
            return "https://example/issues/7\n"
        return ""

    def test_opens_issue_for_warn_but_not_info(self):
        done = notify.sync([Finding("a", "warn", "Warned"), Finding("b", "info", "Fyi")], [], run=self.runner)
        creates = [c for c in self.calls if c[:2] == ["issue", "create"]]
        self.assertEqual(len(creates), 1)
        self.assertIn("watchdog-key:a", creates[0][creates[0].index("--body") + 1])
        self.assertEqual(len(done), 1)

    def test_same_finding_does_not_duplicate_or_spam(self):
        f = Finding("a", "warn", "Warned", "same detail", auto_close=True)
        self.open = [{"number": 3, "body": notify.render(f)}]
        notify.sync([f], [], run=self.runner)
        self.assertFalse([c for c in self.calls if c[:2] in (["issue", "create"], ["issue", "comment"])])

    def test_changed_detail_adds_a_comment(self):
        self.open = [{"number": 3, "body": notify.render(Finding("a", "warn", "W", "old"))}]
        notify.sync([Finding("a", "warn", "W", "new")], [], run=self.runner)
        self.assertTrue([c for c in self.calls if c[:3] == ["issue", "comment", "3"]])
        # the issue body is rewritten, so the same report does not comment again on the next run
        edit = next(c for c in self.calls if c[:3] == ["issue", "edit", "3"])
        self.open = [{"number": 3, "body": edit[edit.index("--body") + 1]}]
        self.calls.clear()
        notify.sync([Finding("a", "warn", "W", "new")], [], run=self.runner)
        self.assertFalse([c for c in self.calls if c[:2] == ["issue", "comment"]])

    def test_recovered_health_issue_closes_but_source_issue_stays(self):
        self.open = [{"number": 3, "body": notify.render(Finding("health-x", "warn", "W", "d", auto_close=True))},
                     {"number": 4, "body": notify.render(Finding("src-y-changed", "warn", "W", "d"))}]
        notify.sync([], ["health-x", "src-y-changed"], run=self.runner)
        closed = [c[2] for c in self.calls if c[:2] == ["issue", "close"]]
        self.assertEqual(closed, ["3"])

    def test_dry_run_touches_nothing(self):
        out = notify.sync([Finding("a", "critical", "Broken")], [], run=self.runner, dry_run=True)
        self.assertEqual(self.calls, [])
        self.assertIn("Broken", out[0])


class SmokeStaticTests(unittest.TestCase):
    """Serve a tiny fake site and check the file-level checks catch what they should."""

    def serve(self, files):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for name, body in files.items():
            p = Path(tmp.name, name)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(body)

        class Quiet(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *a):
                pass

        class Srv(http.server.ThreadingHTTPServer):
            def handle_error(self, *a):
                pass
        srv = Srv(("127.0.0.1", 0), functools.partial(Quiet, directory=tmp.name))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_address[1]}/"

    GOOD_DATA = json.dumps({k: [1] for k in ("components", "tariff", "peakHours", "sources")})
    PAGE = '<script src="./app.js"></script><link href="./a.css" rel="stylesheet">'
    SW = 'const CACHE = "bill-split-v9";'

    def test_healthy_site_has_no_findings(self):
        base = self.serve({"index.html": self.PAGE, "architecture.html": self.PAGE, "app.js": "", "a.css": "",
                           "data.json": self.GOOD_DATA, "sw.js": self.SW,
                           **{f: "x" for f in smoke.OCR_FILES}})
        self.assertEqual(smoke.static_checks(base, "t", expect_sw="bill-split-v9"), [])

    def test_missing_file_bad_data_and_stale_deploy_are_found(self):
        base = self.serve({"index.html": self.PAGE, "architecture.html": self.PAGE, "app.js": "",
                           "data.json": "{}", "sw.js": self.SW})
        keys = {f.key for f in smoke.static_checks(base, "t", expect_sw="bill-split-v10")}
        self.assertEqual(keys, {"smoke-t-assets", "smoke-t-data", "smoke-t-ocr-assets", "smoke-t-sw-version"})

    def test_sw_version_parser(self):
        self.assertEqual(smoke.sw_version(self.SW), "bill-split-v9")


if __name__ == "__main__":
    unittest.main()
