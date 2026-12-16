"""Command line entry point:  python -m watchdog.run --checks sources,health,smoke ...

Examples
  python -m watchdog.run --checks health                       # data checks only (fast)
  python -m watchdog.run --checks sources                      # look at IESCO and NEPRA now
  python -m watchdog.run --checks health,smoke --serve app/dist --label build
  python -m watchdog.run --checks smoke --base-url https://example.org/ --label live --expect-sw-from-repo
Add  --notify github  to open or close issues (needs the gh CLI and GH_TOKEN).
Exit code: 1 when a finding reaches --fail-on (default critical).
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path

from . import health, notify, smoke, sources
from .common import ROOT, SEVERITIES, Finding

ICON = {"critical": "🔴", "warn": "🟠", "info": "🔵"}


def serve(directory: Path):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):  # noqa: D401
            pass
    class Srv(http.server.ThreadingHTTPServer):
        def handle_error(self, request, client_address):  # a client hanging up early is normal
            pass
    srv = Srv(("127.0.0.1", 0), functools.partial(Quiet, directory=str(directory)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}/"


def markdown(findings: list[Finding], ran: list[str]) -> str:
    lines = [f"## Watchdog report ({', '.join(ran)})", ""]
    if not findings:
        lines.append("✅ Everything checked is fine.")
    for f in sorted(findings, key=lambda x: -SEVERITIES.index(x.severity)):
        lines += [f"### {ICON[f.severity]} {f.title}", f.detail, ""]
        if f.action:
            lines += [f"**What to do:** {f.action}", ""]
    return "\n".join(lines)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--checks", default="sources,health", help="comma list of: sources, health, smoke")
    ap.add_argument("--base-url", help="site to test (live or local)")
    ap.add_argument("--serve", help="folder to serve locally and test (for example app/dist)")
    ap.add_argument("--label", default="build", help="build or live; keeps alerts for each apart")
    ap.add_argument("--expect-sw-from-repo", action="store_true", help="flag a deployed site whose cache version differs from app/public/sw.js")
    ap.add_argument("--no-browser", action="store_true", help="skip the browser part of the smoke test")
    ap.add_argument("--state-dir", default=str(ROOT / "watchdog" / "state"))
    ap.add_argument("--out-dir", default=str(ROOT / "watchdog" / "out"))
    ap.add_argument("--notify", choices=["none", "github"], default="none")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--fail-on", choices=["critical", "warn", "never"], default="critical")
    a = ap.parse_args(argv)

    checks = [c.strip() for c in a.checks.split(",") if c.strip()]
    findings: list[Finding] = []
    checked: list[str] = []
    state_dir, out_dir = Path(a.state_dir), Path(a.out_dir)
    state_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    if "health" in checks:
        f, k = health.check_health()
        findings += f
        checked += k

    if "sources" in checks:
        sfile = state_dir / "sources.json"
        state = json.loads(sfile.read_text()) if sfile.exists() else {}
        f, new_state, k = sources.check_sources(sources.load_config(), state)
        findings += f
        checked += k
        sfile.write_text(json.dumps(new_state, indent=1, sort_keys=True) + "\n")

    if "smoke" in checks:
        srv = None
        base = a.base_url
        if a.serve:
            srv, base = serve(Path(a.serve))
        if not base:
            ap.error("--checks smoke needs --base-url or --serve")
        expect = smoke.sw_version((ROOT / "app" / "public" / "sw.js").read_text()) if a.expect_sw_from_repo else None
        f, k = smoke.check_site(base, a.label, expect, browser=not a.no_browser)
        findings += f
        checked += k
        if srv:
            srv.shutdown()

    report = {"ran_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "checks": checks,
              "findings": [f.__dict__ for f in findings], "checked_keys": checked}
    (out_dir / "report.json").write_text(json.dumps(report, indent=1))
    md = markdown(findings, checks)
    (out_dir / "report.md").write_text(md)
    print(md)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as fh:
            fh.write(md + "\n")

    if a.notify == "github" or a.dry_run:
        for line in notify.sync(findings, checked, dry_run=a.dry_run):
            print("•", line)
        if not a.dry_run:
            notify.webhook(findings)

    worst = max((SEVERITIES.index(f.severity) for f in findings), default=-1)
    limit = {"critical": 2, "warn": 1, "never": 99}[a.fail_on]
    return 1 if worst >= limit else 0


if __name__ == "__main__":
    raise SystemExit(main())
