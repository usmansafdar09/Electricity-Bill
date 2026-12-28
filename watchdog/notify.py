"""Turn findings into alerts: GitHub issues, plus an optional chat webhook.

Rules that keep the alerts useful instead of noisy:
* one open issue per finding key; a repeat run adds a comment only if the detail changed
* only warn and critical open issues; info goes to the run summary only
* an issue for a health check closes itself once the check passes again
* issues for "something changed at the source" are left open for a person to review
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import urllib.request

from .common import Finding

LABEL = "watchdog"
MARK = "<!-- watchdog-key:{} -->"
HASH = "<!-- watchdog-hash:{} -->"


def _gh(args: list[str]) -> str:
    r = subprocess.run(["gh", *args], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f"gh {' '.join(args[:3])} failed: {r.stderr.strip()[:300]}")
    return r.stdout


def render(f: Finding) -> str:
    h = hashlib.sha1((f.detail + f.action).encode()).hexdigest()[:10]
    parts = [MARK.format(f.key), HASH.format(h), f"**Severity:** {f.severity}", "", f.detail or "(no detail)"]
    if f.action:
        parts += ["", "**What to do**", f.action]
    parts += ["", "_Raised by the watchdog (see watchdog/README.md). "
              + ("It closes itself when the check passes again._" if f.auto_close else "Close this issue after you have reviewed it._")]
    return "\n".join(parts)


def sync(findings: list[Finding], checked_keys: list[str], run=_gh, dry_run: bool = False) -> list[str]:
    """Open, update and close issues. Returns a list of what was done."""
    done: list[str] = []
    actionable = [f for f in findings if f.severity in ("warn", "critical")]
    if dry_run:
        return [f"would raise: [{f.severity}] {f.title}" for f in actionable]

    run(["label", "create", LABEL, "--color", "D93F0B", "--description", "Raised by the watchdog", "--force"])
    open_issues = json.loads(run(["issue", "list", "--label", LABEL, "--state", "open", "--limit", "200",
                                  "--json", "number,body"]) or "[]")
    by_key = {}
    for i in open_issues:
        m = re.search(r"watchdog-key:([^ ]+) -->", i.get("body") or "")
        if m:
            by_key[m.group(1)] = i

    now_keys = {f.key for f in findings}
    for f in actionable:
        body = render(f)
        if f.key in by_key:
            issue = by_key[f.key]
            old = re.search(r"watchdog-hash:([0-9a-f]+)", issue.get("body") or "")
            new = re.search(r"watchdog-hash:([0-9a-f]+)", body)
            if not old or not new or old.group(1) != new.group(1):
                run(["issue", "comment", str(issue["number"]), "--body", "Update:\n\n" + f.detail])
                # Save the new report on the issue, so the next run compares with it, not with the first one.
                run(["issue", "edit", str(issue["number"]), "--title", f"[watchdog] {f.title}", "--body", body])
                done.append(f"updated #{issue['number']}: {f.title}")
        else:
            out = run(["issue", "create", "--title", f"[watchdog] {f.title}", "--body", body, "--label", LABEL]).strip()
            done.append(f"opened {out or f.title}")

    for key, issue in by_key.items():
        if key in checked_keys and key not in now_keys and "closes itself" in (issue.get("body") or ""):
            run(["issue", "comment", str(issue["number"]), "--body", "The check passes again, so this alert is closed."])
            run(["issue", "close", str(issue["number"])])
            done.append(f"closed #{issue['number']} (recovered)")
    return done


def webhook(findings: list[Finding], url: str | None = None) -> bool:
    """POST a short summary to a chat webhook (Slack, Discord, Teams-compatible 'text')."""
    url = url or os.environ.get("WATCHDOG_WEBHOOK_URL")
    items = [f for f in findings if f.severity in ("warn", "critical")]
    if not url or not items:
        return False
    text = "Bill-split watchdog:\n" + "\n".join(f"- [{f.severity}] {f.title}" for f in items[:10])
    req = urllib.request.Request(url, data=json.dumps({"text": text, "content": text}).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=20).read()
        return True
    except Exception:  # noqa: BLE001 - an alert channel failing must not fail the run
        return False
