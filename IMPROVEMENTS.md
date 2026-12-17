# Improvements

What the app (IESCO only, December 2026) still needs, in priority order. P0 blocks a public release, P1 makes it trustworthy and useful, P2 is polish and growth. Each item says why it matters.

## P0: before anyone else uses it

| # | Improvement | Why |
| --- | --- | --- |
| 1 | **Test with at least 5 real 2026 IESCO bills** across slabs, then fix whatever breaks. Progress: one real 2026 online bill (time-of-use) now reads and splits correctly; the rest was built on a 2023 sample. | Rates, tax percentages and line names have changed since 2023, and printed bills vary from the online layout. One bill proves one layout, not every slab. |
| 2 | **Done: slab-rate check in the app** (units and consumer type, residential A-1 only), and a **time-of-use rate check** (peak and off-peak units at the guide rates, with the left-over read as fixed charges). Still to do: validate both on real 2026 bills. | It answers the question people actually ask: "was my cost of electricity calculated at the right rate for my units?" The Python version already exists and is tested. |
| 3 | **Review the unprotected-slab rule and the protected / Life Line rules** with someone from the power sector. | The rule "the total-units slab rate applies to all units" is inferred from one bill. Protected and Life Line consumers have eligibility rules we have not implemented. A wrong rule means a wrong "your bill is fine". |
| 4 | **Done: rounding is modelled.** The bill rounds two sub-totals (current bill and the fuel-adjustment group) up to the next rupee, which explains the Rs0.91 gap. The app now shows it as "Rounded up by the bill". Inferred from one bill, so confirm on more; the Rs1 tolerance stays as a safety margin. | Without this, a legitimate bill with two round-ups could exceed Rs1 and be refused. |
| 5 | **Done: "not an official IESCO app" notice** (banner and footer). Still to do: confirm the IESCO name and colour use is acceptable. Original item: **Add a "not an official IESCO app" notice** and check the use of the IESCO name and colours. | The app borrows the IESCO name and logo colours. Users must not think it is issued by IESCO or NEPRA, and the owner should confirm the naming is acceptable. |
| 6 | **Done: the app says what is estimated and where each number comes from.** A card under the results lists, for each group on screen, whether it is estimated or printed on the bill, what the estimate rests on, the rates' as-of dates, and the document and page (linked). Still to do: add the same note to the share picture. Original item: **Say clearly in the app what is estimated.** | Capacity, energy and delivery are not printed on a bill. They come from NEPRA's average shares for IESCO, not the user's slab. Users should see that, and the README promises a source on every number. |

## P1: accuracy and coverage

| # | Improvement | Why |
| --- | --- | --- |
| 7 | **Per-category shares** instead of one average for all consumers. | Cross-subsidy means a residential slab and a commercial tariff do not have the same capacity share. NEPRA's cost-of-service material may allow this; if not, keep the average and label it. |
| 8 | **Partly done: more of the bill.** Done: the 2026 layout (taxes as one line, FFCA, grand total), a time-of-use consumer type with separate normal and peak units. Still to do: fixed charges per kW from the sanctioned load or maximum demand, minimum charge, three-phase, arrears and previous balance, credits and negative lines. | Arrears, credits and the like still go into "Any other line" and are shown unclassified. Arrears in particular are common and would distort the split. |
| 9 | **Check the printed adjustments against published ones.** Compare the FPA and QTA on the bill with NEPRA's monthly fuel adjustment and quarterly adjustment decisions for that period. | FPA is based on the units of the month it relates to and shows up with a lag, and the surcharge rate changes by period. A check against the published rate can tell a user "this matches NEPRA" or "this differs, ask IESCO". |
| 10 | **A refresh process for rates.** A checklist or script for each new NEPRA determination (the next rebasing is due from January 2027), monthly fuel adjustment, quarterly adjustment and a new tariff guide. Show a clear message when a bill date is outside the loaded periods. The flow is described on the "How it works" page (card C). | The data only covers January to December 2026, so the app already refuses other dates. Time-of-use rates are from the Feb 2026 guide; rates for July to December 2026 were not found. Without a routine it goes stale. The watchdog (item 30) now warns 45 days before the NEPRA rates expire and when a source page changes; the update steps themselves are in `watchdog/README.md` (runbook). |
| 11 | **Fill in `checksum_sha256` and `local_path` in `source_document.csv`** (the peak-hours source is now registered as document 9; its page is not recorded) and have `build_data.py` fail if a rate has no source. | The README rule is that a number without a source is not shown. The build should enforce it. |
| 12 | **Other DISCOs.** Tariffs for ex-WAPDA DISCOs are uniform, so capacity and energy shares are probably national and only the distribution margin differs. Verify this, then add LESCO, FESCO and others one at a time with their own sample bills. | The IESCO-only scope was a data limit, not a design limit. K-Electric is separate and needs its own work. |

## P1: product and usability

| # | Improvement | Why |
| --- | --- | --- |
| 13 | **Done: plain-language help** (English and Urdu, right-to-left). Still to do: native-speaker review of the Urdu. Original item: **Plain-language help** next to each bucket (what a capacity charge is, why you pay it even if you use nothing, what the surcharge is for), in English and **Urdu with right-to-left layout**. | Most users do not know these terms. Explaining them is the point of the app. |
| 14 | **Done:** **"Where does your Rs 100 go?"** and an effective Rs-per-unit figure. (A "follow your payment" flow diagram was tried and removed as redundant.) | Easier to grasp and share than a table of rupee amounts. |
| 15 | **Save past bills on the device and compare months.** Use local storage with an export button. | A user can see trends and summer spikes. Keeping it on the device preserves the "nothing is uploaded" promise. |
| 16 | **Done (check on real phones):** **Share as an image** with the sensitive fields left out. | This is how it spreads. It must not include name, address, consumer ID or meter numbers. |
| 17 | **Done:** **Better input handling:** inline validation, a thousands separator while typing, a clear message about which line is most likely wrong when the totals don't match, and entering units consumed. | Today a mismatch only says "recheck". Users need to know where to look. |
| 18 | **Partly done: photo entry on the device**, with a "your bill in plain words" summary (total units, comparison with the 12-month average, month-by-month units chart, pay-by date, peak / normal split on request). Two reading passes are merged; the 2026 layout and the two meter rows (first row normal hours, second peak) read correctly on one real bill. Reading is still weak on low-resolution images (the 585 px sample gave only 2 values) and sometimes misses the second meter row, in which case the app asks to check the units. A "read aloud" button was built and then removed at the owner's request. Still to do: test with real phone photos, tune the parser. Original item: **Photo or OCR entry, on the device.** | Typing about ten numbers is the biggest barrier. Run recognition in the browser so the bill image never leaves the phone, and always show the values for the user to confirm. |
| 19 | **Done (screen-reader and keyboard test still to do):** **Accessibility pass:** a text alternative for the donut, contrast check of the bar colours, keyboard order, larger tap targets. Dark theme and a system/light/dark switch are done. The chart now has a text description, bar colours are at least 3:1 (amber and purple were added, departing from logo-only colours) and tap targets are at least 40 px. | The chart currently says only "Bill split chart". The light-blue and silver bars on white need a contrast check. |

## Added since: time-of-use, peak hours and the explainer page

| # | Improvement | Why |
| --- | --- | --- |
| 26 | **Done: seasonal peak hours** saved to `data/reference/tou_peak_hours.csv` and shown next to the peak / normal split and in the time-of-use check. Still to do: **confirm the windows on an IESCO notice.** | The windows were read from a NEPRA decision about PESCO. A wrong window tells people the wrong hours to avoid. |
| 27 | **Done: "How it works" page** in English and Urdu, with live figures from the data file. Still to do: native-speaker review of its Urdu. | It lets people and reviewers see where each number comes from and what is still inferred. |
| 28 | **Time-of-use fixed charge:** ask for the sanctioned load or maximum demand (optional) and check the fixed charge exactly instead of "about 3 kW". | The check now reads the left-over as fixed charges and only flags values that are not a plausible kW figure. It cannot prove an error without the load the bill used. |
| 29 | **Done: landing-page animation** (power plant, pylons and a home, paused for people who prefer reduced motion). | Makes the first screen friendlier. No action needed. |

## P2: engineering

| # | Improvement | Why |
| --- | --- | --- |
| 20 | **One set of golden test cases** shared by the Python and TypeScript engines. | Two engines can drift. A shared JSON file of inputs and expected outputs makes both fail together. |
| 21 | **Automated checks** (tests, type check, build) on every change, plus a browser test of the form to result flow. Today: 19 Python and 47 app tests, strict type check, all run by hand. | The UI has only been checked by hand so far. |
| 22 | **Update notice** when a new version of the offline cache is ready. | Users with the installed app can otherwise keep old rates without knowing. |
| 23 | **Host it as a static site** and add a content security policy. | The app has no backend, so any static host works. The policy blocks anything unexpected from loading. |
| 24 | **Keep no analytics by default.** If usage counts are ever added, make them anonymous and opt-in. | The privacy promise is the main reason people can trust an app that handles their bills. |
| 25 | **Note for developers:** run `npm install` from a normal local folder. | It failed on a mounted or synced drive in my workspace because that drive does not support symlinks. |
| 30 | **Done: watchdog** (`watchdog/`, with the two workflow files in `watchdog/workflows/`): watches IESCO's tariff guide and NEPRA's news for changes, checks our data (valid, in step, rates not expired, tariff not stale), drives a fresh build and the live site in a real browser, and raises or closes GitHub issues. Still to do: **copy `watchdog/workflows/*.yml` (three files) to `.github/workflows/`, push the repo to GitHub, set `SITE_URL`, run the workflow once for the baseline**, and confirm the IESCO page check on the first real run (it may need adjusting to the page's real layout). | Rates and rules change without notice, and the NEPRA rates in the data end on 31 Dec 2026, after which every new bill fails. A silent failure costs more trust than a late update. |
| 31 | **Deploy to GitHub Pages** with `watchdog/workflows/deploy.yml` (copy it to `.github/workflows/`, set Pages source to GitHub Actions), then set `SITE_URL` so the watchdog keeps testing the live site. | Until there is a live address the watchdog only tests fresh builds. |

## Suggested order

0. **Before 31 Dec 2026:** add the next NEPRA component rates (item 10); the watchdog raises this alert.
0a. **Tariff guide check, 18 Dec 2026:** IESCO's tariff guide still cites SRO 279(I)/2026 (Feb 2026); no newer SRO found, so the stale-tariff alert was closed by hand. NEPRA's CY2027 IESCO decision was not yet published (rebasing is due from 1 Jan 2027; last year's decision came on 7 Jan). Recheck when the CY2027 rebasing is notified.
1. Item 1 (real bills). Items 2, 4, 5 and 8 are built and need checking against those bills; item 26 (confirm peak hours) is quick.
2. Items 3 and 6 (expert review, estimate labelling).
3. Items 8, 9, 10 and 11 (remaining bill lines, adjustment check, refresh routine, sources on every file).
4. Items 13, 15, 16 and 27 (Urdu review, history, sharing on real phones).
5. Items 7, 12 and 18 (per-category shares, other DISCOs, finishing photo entry).
