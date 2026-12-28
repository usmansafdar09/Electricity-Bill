# Watchdog

Two jobs, one tool:

1. **Notice when the world changes.** IESCO publishes a new tariff guide, NEPRA issues a new determination, the rates we ship stop being valid.
2. **Notice when the app breaks.** A file goes missing from the deploy, a script throws, the sample bill stops producing a split, offline support stops working.

It runs on GitHub Actions four times a day, opens a GitHub issue for anything that needs a person, and closes the issue by itself once a health check passes again.

## Why it works from the outside

The app has no server and sends nothing home. That is a promise to users, so we do **not** add error reporting from their phones. Instead a synthetic user (a real browser, driven by Playwright) uses the app the way a person would, on a build and on the live site, on a schedule.

## What it checks

| Check | Looks at | Raises | Closes itself? |
| --- | --- | --- | --- |
| `src-iesco-tariff-guide-rates` | Is every slab rate in `iesco_retail_tariff_2026-02.csv` still printed on IESCO's tariff guide page? | warn | yes |
| `src-iesco-tariff-guide-changed` / `-sro` | Any change to the tariff rows, or a new S.R.O. heading | warn | no, review then close |
| `src-nepra-news-new-*`, `src-nepra-home-new-*`, `src-iesco-news-new-*` | New items matching our keywords. IESCO, determination, rebasing, tariff, time-of-use and surcharge items are **warn**. Monthly fuel and quarterly adjustments are **info** (printed on the bill, no app change needed) | warn / info | no, review then close |
| `src-*-structure` | A page that used to list items or a tariff table now shows none (redesign or move) | warn | yes |
| `src-*-unreachable` | A source failed to load 3 runs in a row | warn | yes |
| `health-data-json` | `app/public/data.json` exists and has every section | critical | yes |
| `health-build-data` | The data build runs on the current CSV files | critical | yes |
| `health-data-sync` | `data.json` equals what the CSV files build today | warn | yes |
| `health-rates-expiring` | NEPRA component rates run out within 45 days, or have ended and the app is carrying them forward | warn | yes |
| `health-rates-expired` | No NEPRA component rates cover today, and they ended over 180 days ago or are incomplete | critical | yes |
| `health-tariff-stale` | The newest retail tariff we hold is over 400 days old | warn | yes |
| `health-rate-sanity` | Rates are positive, add up to a plausible Rs per unit, slabs rise | critical | yes |
| `health-engine-smoke` | The Python engine reconciles a known bill using the shipped rates | critical | yes |
| `smoke-<build\|live>-pages` / `-assets` | Both pages load and every file they reference is served | critical | yes |
| `smoke-*-data` / `-ocr-assets` | `data.json` parses; the OCR engine files exist (photo reading) | critical | yes |
| `smoke-*-sample-flow` | In a browser: a typed sample bill shows a split with Capacity, Energy, Delivery | critical | yes |
| `smoke-*-urdu` / `-architecture` | Urdu makes the page right-to-left; the How it works page renders | critical | yes |
| `smoke-*-js-errors` | Any script error, console error or 4xx/5xx for our own files while using the app | critical | yes |
| `smoke-*-sw` / `-offline-cache` | The service worker activates and has cached the app shell | warn | yes |
| `smoke-live-sw-version` | The deployed cache version equals `app/public/sw.js` (a stale deploy) | warn | yes |

The first run on a new machine only **records a baseline** of what is on the source pages. It will not alert about things that were already published.

## Set it up (once)

1. **Copy the workflow files** from `watchdog/workflows/` (`ci.yml`, `watchdog.yml` and `deploy.yml`) into a new folder `.github/workflows/` at the project root (the same level as `app/` and `watchdog/`). GitHub only runs workflows from that folder. Then push the repository to GitHub.
2. In the repository, open **Settings, Actions, General** and allow workflows to read and write (the watchdog saves `watchdog/state/` and opens issues).
3. To watch the live site, add a repository **variable** (Settings, Secrets and variables, Actions, Variables) named `SITE_URL` with the address of the deployed app, for example `https://example.org/bill/`.
4. Optional: add a **secret** named `WATCHDOG_WEBHOOK_URL` to also post to Slack or Discord.
5. Watch the repository (the bell icon, "All activity" or "Issues") so GitHub emails you when an issue opens.
6. Run **Actions, Watchdog, Run workflow** once to record the baseline and see the first report.

Notes
- GitHub switches scheduled workflows off after 60 days without any repository activity. A push, or pressing "Run workflow", turns them back on.
- If the main branch is protected against direct pushes, the "Save what the watchdog has seen" step cannot push. Allow the Actions bot to push, or the same source changes will be reported again on each run.
- Commit `app/package-lock.json` once it exists. The workflows use `npm install`; switch them to `npm ci` for exact versions.

## Run it yourself

```
python -m watchdog.run --checks health                          # data checks, takes a second
python -m watchdog.run --checks sources                         # look at IESCO and NEPRA now
python -m watchdog.run --checks health,smoke --serve app/dist   # test a local build in a browser
python -m watchdog.run --checks smoke --base-url https://your-site/ --label live --expect-sw-from-repo
python -m watchdog.run --checks health --notify github --dry-run  # show which issues it would open
```

The smoke test needs Playwright: `pip install -r watchdog/requirements.txt && python -m playwright install chromium`. Set `CHROME_PATH` to use an installed Chrome instead. Reports are written to `watchdog/out/report.md` and `report.json`.

Rehearse an alarm without breaking anything: `WATCHDOG_TODAY=2027-01-05 python -m watchdog.run --checks health` pretends it is January and raises the "rates carried forward" warning. A date after June 2027 raises the "rates expired" critical.

## Runbook: what to do when an alert arrives

| Alert | First look | Fix |
| --- | --- | --- |
| Rates in our data are no longer on the page, or the tariff table changed | Open the IESCO tariff guide page. Is there a new S.R.O. or month? | Save the new document in `data/raw/iesco/`, add a row to `source_document.csv`, update `iesco_retail_tariff_*.csv` (set `source_page`), run `npm run data`, run all tests, bump the cache version in `app/public/sw.js`, deploy. Update `IMPROVEMENTS.md` and the README "Unconfirmed rules" if a rule changed. |
| New IESCO or NEPRA item that may affect our rates | Read the item. Is it a new determination, rebasing, tariff rationalisation, time-of-use or surcharge change? | Same as above for the component rates (`tariff_component_iesco_*.csv`, with the page number). If it changes a rule, not a number, add it to the unconfirmed rules and note which bills are affected. |
| NEPRA component rates run out or expired | `data/reference/tariff_component_iesco_cy2026.csv` | Find the next IESCO determination or rebasing decision, add its rows, run `npm run data` and the tests, deploy **before** the date. After the date every new bill shows "No NEPRA rates are loaded". |
| Retail tariff is old | IESCO tariff guide page | If a newer guide exists, as above. If not, close the issue and note the check. |
| `data.json` out of step | `git diff` after `npm run data` | Commit the rebuilt `data.json`. |
| Source unreachable | Open the page in a browser | If it moved, edit `watchdog/sources.json`. |
| Smoke test failed (build or live) | Download the run's report, then open the site with the browser console open | Fix, push, and the alert closes on the next run. For a live failure, check the deploy first. |
| Stale deploy (`sw-version`) | Is the latest build deployed? | Redeploy. |

## Add a source or change a keyword

Edit `watchdog/sources.json`. A `news` source needs a `url`, `keywords`, and optional `classify` rules (first match wins) that decide whether a new item is a **warn** (opens an issue) or **info** (listed in the run summary only). A `tariff_page` source needs the `url` and the `csv` whose rates it should find on the page. The unit tests in `tests/test_watchdog.py` show each case.

## Limits (be honest about these)

- It detects that a **page changed**, not what a new document says. A person reads the document and updates the data. Automatic parsing of regulator PDFs would be fragile and could put a wrong rate in front of users, which we judge worse than a late one.
- The IESCO tariff page check assumes the rates are printed as text on that page. If the first run reports "no tariff table found", the page is built differently from what the checker expects: open it, and adjust `tariff_lines` in `sources.py` or the source entry.
- NEPRA's site can be slow or block automated requests. A source is only reported unreachable after 3 runs in a row.
- It cannot tell whether a published change applies to IESCO residential bills. It tells you something happened; you decide.
- The browser test types in a sample bill; it does not use a photo. It checks that the OCR files exist, not that the reading is accurate.
