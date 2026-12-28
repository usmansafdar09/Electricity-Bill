"""Does the PWA actually work? A synthetic user, run on a schedule.

Runs against a local build (CI) or the live site (SITE_URL). The app has no
server and sends nothing home (that is a privacy promise), so breakage cannot be
reported from users' phones. We test it from the outside instead, the way a user
would meet it:

  1. every file the pages point to is really served (no 404s)
  2. data.json loads and parses; the OCR engine files exist (photo reading)
  3. in a real browser: no script errors, a typed sample bill gives a split, Urdu flips
     the page to right-to-left, the How it works page opens
  4. the service worker registers and has cached the app shell (offline support)
  5. optionally: the deployed service-worker version matches the repo

Playwright is optional: without it, steps 1, 2 and 5 still run.
"""
from __future__ import annotations

import json
import os
import re
from urllib.parse import urljoin, urlparse

from .common import Finding, fetch, FetchError, status_of

PAGES = ["", "architecture.html"]
OCR_FILES = [
    "ocr/worker.min.js",
    "ocr/core/tesseract-core-simd-lstm.wasm.js",
    "ocr/core/tesseract-core-lstm.wasm.js",
    "ocr/lang/eng.traineddata.gz",
    # PaddleOCR models and the WebAssembly runtime that runs them (the main reader).
    "ocr/paddle/det.onnx",
    "ocr/paddle/rec.onnx",
    "ocr/paddle/keys.txt",
    "ocr/ort/ort-wasm-simd.wasm",
]
EXPECT_WORDS = ["Capacity", "Energy", "Delivery"]  # words the English result must show
# Format reference only (March 2023 IESCO bill, identifiers removed). Its lines add up to the
# amount payable, so it exercises the whole calculator; the split itself is not a real 2026 one.
SAMPLE_BILL = {
    "date": "2026-06-15", "cost": "10,033", "payable": "15,652", "units": "393",
    "fpa": "266.67", "qta": "1,262.16", "ed": "169", "gst": "2,334", "gstFpa": "46",
    "edFpa": "4", "tv": "35", "surcharge": "1,501.26",
}


def smoke_keys(label: str) -> list[str]:
    return [f"smoke-{label}-{s}" for s in
            ("pages", "assets", "data", "ocr-assets", "sw-version", "browser-unavailable",
             "js-errors", "sample-flow", "urdu", "architecture", "sw", "offline-cache")]


def _refs(html: str) -> list[str]:
    """Same-site files a page loads (scripts, styles, icons, manifest)."""
    found = re.findall(r'(?:src|href)=["\']([^"\'#]+)["\']', html)
    return [u for u in found if not re.match(r"^(?:[a-z]+:|//|mailto:|tel:|data:)", u, re.I) or u.startswith(("http://", "https://"))]


def sw_version(sw_js: str) -> str | None:
    m = re.search(r'CACHE\s*=\s*["\']([^"\']+)["\']', sw_js)
    return m.group(1) if m else None


def static_checks(base: str, label: str, expect_sw: str | None = None) -> list[Finding]:
    k = lambda s: f"smoke-{label}-{s}"  # noqa: E731
    out: list[Finding] = []
    base = base.rstrip("/") + "/"
    host = urlparse(base).netloc

    # 1. pages and the files they load
    refs: set[str] = set()
    for p in PAGES:
        try:
            _, html = fetch(urljoin(base, p), retries=1)
        except FetchError as e:
            out.append(Finding(k("pages"), "critical", f"Page does not load: /{p}", f"{base}{p}: {e}",
                               "Check the deployment. If the site is down, the app is down.", auto_close=True))
            continue
        for u in _refs(html):
            full = urljoin(urljoin(base, p), u)
            if urlparse(full).netloc == host:
                refs.add(full)
    missing = sorted(u for u in refs if not 200 <= status_of(u) < 400)
    if missing:
        out.append(Finding(k("assets"), "critical", f"{len(missing)} file(s) the pages need return an error",
                           "\n".join(f"- {u}" for u in missing[:15]),
                           "The deploy is missing files, or a path changed. Rebuild and redeploy.", auto_close=True))

    # 2. data.json
    try:
        _, body = fetch(urljoin(base, "data.json"), retries=1)
        d = json.loads(body)
        if not all(d.get(x) for x in ("components", "tariff", "peakHours", "sources")):
            raise ValueError("a section of data.json is empty")
    except Exception as e:  # noqa: BLE001
        out.append(Finding(k("data"), "critical", "data.json does not load or is incomplete", str(e),
                           "Run `npm run data`, rebuild and redeploy.", auto_close=True))

    # OCR engine files (photo reading fails silently without them)
    bad = [f for f in OCR_FILES if not 200 <= status_of(urljoin(base, f)) < 400]
    if bad:
        out.append(Finding(k("ocr-assets"), "critical", "Photo reading is broken: OCR files are not served",
                           "\n".join(f"- {b}" for b in bad),
                           "Run `npm install` then `npm run build` (the prebuild step copies public/ocr) and redeploy.",
                           auto_close=True))

    # 5. deployed version vs repo
    if expect_sw:
        try:
            _, sw = fetch(urljoin(base, "sw.js"), retries=1)
            live = sw_version(sw)
            if live != expect_sw:
                out.append(Finding(k("sw-version"), "warn", "The deployed app is not the latest version",
                                   f"Deployed cache version is {live}, the repo has {expect_sw}.",
                                   "Redeploy the latest build, or wait for the deploy to finish.", auto_close=True))
        except FetchError as e:
            out.append(Finding(k("sw-version"), "warn", "sw.js could not be read", str(e), "", auto_close=True))
    return out


def browser_checks(base: str, label: str, timeout_ms: int = 20000) -> list[Finding]:
    k = lambda s: f"smoke-{label}-{s}"  # noqa: E731
    out: list[Finding] = []
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return [Finding(k("browser-unavailable"), "info", "Browser checks skipped: playwright is not installed", "",
                        "pip install -r watchdog/requirements.txt && playwright install chromium", auto_close=True)]

    base = base.rstrip("/") + "/"
    host = urlparse(base).netloc
    with sync_playwright() as p:
        launch = {"args": ["--no-sandbox"]}
        if os.environ.get("CHROME_PATH"):
            launch["executable_path"] = os.environ["CHROME_PATH"]
        browser = p.chromium.launch(**launch)
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        errors: list[str] = []
        page.on("pageerror", lambda e: errors.append(f"script error: {str(e)[:200]}"))
        page.on("console", lambda m: errors.append(f"console error: {m.text[:200]}") if m.type == "error" and "Failed to load resource" not in m.text else None)
        page.on("response", lambda r: errors.append(f"HTTP {r.status}: {r.url}") if r.status >= 400 and urlparse(r.url).netloc == host else None)

        # 3a. the main flow
        try:
            page.goto(base, wait_until="load", timeout=timeout_ms)
            page.click("#figures > summary", timeout=timeout_ms)
            for name, value in SAMPLE_BILL.items():
                page.fill(f"input[name={name}]", value, timeout=timeout_ms)
            page.click("button[type=submit]", timeout=timeout_ms)
            page.wait_for_selector("#result:not([hidden])", timeout=timeout_ms)
            text = page.inner_text("#result")
            gone = [w for w in EXPECT_WORDS if w not in text]
            if gone or not re.search(r"Rs\s?[\d,]+", text):
                raise AssertionError(f"result is missing {gone or 'amounts'}")
            if page.query_selector("#result .error, #error:not([hidden])"):
                raise AssertionError("an error message is showing for the sample bill")
        except Exception as e:  # noqa: BLE001
            out.append(Finding(k("sample-flow"), "critical", "The calculator does not produce a split for the sample bill",
                               f"{type(e).__name__}: {str(e)[:300]}",
                               "Open the site, type in the figures from SAMPLE_BILL, and look at the browser console. Check data.json and the last deploy.",
                               auto_close=True))

        # 3b. Urdu flips the page to right-to-left
        try:
            page.click(".lang button[data-lang=ur]", timeout=timeout_ms)
            page.wait_for_function("document.documentElement.dir === 'rtl'", timeout=5000)
        except Exception as e:  # noqa: BLE001
            out.append(Finding(k("urdu"), "critical", "Switching to Urdu does not make the page right-to-left",
                               str(e)[:300], "Check i18n.ts and the language switch.", auto_close=True))

        # 3c. How it works page
        try:
            ap = ctx.new_page()
            ap.on("pageerror", lambda e: errors.append(f"architecture script error: {str(e)[:200]}"))
            ap.goto(base + "architecture.html", wait_until="load", timeout=timeout_ms)
            ap.wait_for_selector("h1", timeout=8000)
            if len(ap.inner_text("body")) < 800:
                raise AssertionError("the page body is almost empty")
            ap.close()
        except Exception as e:  # noqa: BLE001
            out.append(Finding(k("architecture"), "critical", "The How it works page does not render",
                               str(e)[:300], "Check architecture.ts and arch-content.ts.", auto_close=True))

        if errors:
            out.append(Finding(k("js-errors"), "critical", f"{len(errors)} error(s) in the browser while using the app",
                               "\n".join(f"- {e}" for e in dict.fromkeys(errors))[:1500],
                               "Open the site with the browser console visible and reproduce.", auto_close=True))

        # 4. service worker + offline cache (fresh page so the SW can take control)
        try:
            sp = ctx.new_page()
            sp.goto(base, wait_until="load", timeout=timeout_ms)
            sp.wait_for_function(
                "navigator.serviceWorker && navigator.serviceWorker.getRegistration().then(r => !!(r && r.active))",
                timeout=10000)
            _, sw_text = fetch(base + "sw.js", retries=1)
            want = re.findall(r'"(\./[^"]*)"', sw_text.split("SHELL", 1)[-1].split("]", 1)[0])
            cached = sp.evaluate(
                "async (v) => { const c = await caches.open(v); return (await c.keys()).map(r => new URL(r.url).pathname); }",
                sw_version(sw_text))
            absent = [w for w in want if urlparse(urljoin(base, w)).path not in cached]
            if absent:
                out.append(Finding(k("offline-cache"), "warn", "Offline cache is missing app files",
                                   "Not cached: " + ", ".join(absent), "Check the SHELL list in sw.js.", auto_close=True))
            sp.close()
        except Exception as e:  # noqa: BLE001
            out.append(Finding(k("sw"), "warn", "The service worker did not register or activate",
                               str(e)[:300], "Offline use will not work. Check sw.js and that the site is served over HTTPS.",
                               auto_close=True))
        browser.close()
    return out


def check_site(base: str, label: str, expect_sw: str | None = None, browser: bool = True) -> tuple[list[Finding], list[str]]:
    findings = static_checks(base, label, expect_sw)
    if browser:
        findings += browser_checks(base, label)
    return findings, smoke_keys(label)
