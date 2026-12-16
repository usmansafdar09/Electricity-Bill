"""Shared pieces of the watchdog: the Finding record, dates and HTTP helpers.

WHY a separate "watchdog" instead of more unit tests: unit tests prove the code
is right on the day it is written. They cannot notice that IESCO published a new
tariff guide, that NEPRA's rates run out at the end of the year, or that the
live site stopped serving a file. The watchdog watches the world and the
deployed app, on a schedule, and raises an alert when something needs a human.

Standard library only, so it runs anywhere. Playwright is needed just for the
browser smoke test (see smoke.py).
"""
from __future__ import annotations

import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_UA = "Mozilla/5.0 (compatible; bill-split-watchdog/1.0)"

# critical: the app is broken or will be broken for users. warn: a person should
# look soon. info: worth knowing, never opens an issue.
SEVERITIES = ("info", "warn", "critical")


@dataclass
class Finding:
    key: str            # stable id, used to avoid duplicate alerts
    severity: str       # info | warn | critical
    title: str          # one line, shown as the alert title
    detail: str = ""    # what exactly we saw
    action: str = ""    # what a person should do about it
    auto_close: bool = False  # True: the alert closes itself when the check passes again

    def __post_init__(self):
        if self.severity not in SEVERITIES:
            raise ValueError(f"bad severity {self.severity!r}")


def today() -> date:
    """Today's date. WATCHDOG_TODAY (YYYY-MM-DD) lets tests and drills fake it."""
    forced = os.environ.get("WATCHDOG_TODAY")
    return date.fromisoformat(forced) if forced else date.today()


class FetchError(Exception):
    """A page could not be fetched (network, timeout or an HTTP error)."""


def fetch(url: str, *, timeout: float = 25, retries: int = 2, ua: str = DEFAULT_UA) -> tuple[int, str]:
    """GET a page as text. Retries transient failures; gives up at once on 4xx."""
    last = "no attempt"
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": ua, "Accept": "text/html,application/json,*/*;q=0.8"}
            )
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read(6_000_000)
                return r.status, body.decode(r.headers.get_content_charset() or "utf-8", "replace")
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if 400 <= e.code < 500 and e.code != 429:
                break  # retrying a 404 or a block does not help
        except Exception as e:  # noqa: BLE001 - any network failure is just "unreachable"
            last = f"{type(e).__name__}: {e}"
        if attempt < retries:
            time.sleep(1.5 * (attempt + 1))
    raise FetchError(last)


def status_of(url: str, *, timeout: float = 25, ua: str = DEFAULT_UA) -> int:
    """HTTP status of a URL without raising for 4xx/5xx (0 = unreachable)."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": ua})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            r.read(1024)
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:  # noqa: BLE001
        return 0
