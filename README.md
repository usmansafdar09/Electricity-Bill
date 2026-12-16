# Where did my electricity bill go?

A free Urdu and English calculator that splits one household electricity bill into capacity, energy, delivery, adjustments, taxes and the circular-debt surcharge. It covers **IESCO only**. It is an independent tool, not an official IESCO app. The full problem statement and scope live in the project doc.

## What the app does

- **Splits a bill** from the figures you type, or from a photo. Works for ordinary meters and for time-of-use (peak / off-peak) meters. Shows a ring chart, a "Where does your Rs 100 go?" grid and the Rs-per-unit cost.
- **Reads a bill photo on the phone** (tesseract.js, two reading passes merged) and fills the form for you to check. It handles the 2023 layout and the 2026 online layout (net charges, taxes as one line, FFCA, grand total). The photo and the recognised text are never uploaded or stored.
- **Explains the bill in plain words**: total units, comparison with the 12-month average, a month-by-month units chart, the pay-by date and the late amount. The peak / normal split is one tap away, and shows the season's peak hours.
- **Says what is estimated**: a card under the results marks each group as estimated or printed, shows the rates' as-of dates and links the document and page behind each number.
- **Checks the rate**: for an ordinary meter, whether the cost of electricity matches the slab rate for the units. For a time-of-use meter, whether the cost matches the guide's peak and off-peak rates plus a plausible fixed charge.
- **Shares a picture** of the split with name, address and numbers left out.
- **English and Urdu** (right-to-left), light, dark or system theme, works offline after the first visit.
- **A "How it works" page** (`architecture.html`, linked from the footer): the pipeline, what runs where, the three flows, live figures from the data file and what is not yet confirmed.

## Layout

| Path | Purpose |
| --- | --- |
| `engine/split.py` | The split logic. Pure functions, no dependencies. |
| `engine/components.py` | Loads the NEPRA component shares for a bill date. |
| `engine/expected_charge.py` | Looks up the 2026 IESCO slab rate and compares it with the billed cost of electricity. |
| `tests/` | 19 Python unit tests. `tests/fixtures/` holds a format-sample bill with identifiers removed. |
| `data/reference/` | The populated tables: `tariff_component_iesco_cy2026.csv` (NEPRA CY2026 shares), `iesco_retail_tariff_2026-02.csv` (Feb 2026 tariff guide, residential and commercial, including the time-of-use row), `tou_peak_hours.csv` (seasonal peak windows) and `source_document.csv`. |
| `data/schema/` | CSV headers for each table. |
| `data/raw/` | Original downloaded documents, never edited: `iesco/`, `nepra/`, `bills/` (git-ignored). |
| `app/` | The PWA: Vite + TypeScript (strict), no backend. Run: `cd app && npm install && npm run dev` (use a normal local drive). Tests: `npm test` (47). `npm run data` rebuilds `public/data.json` from `data/reference/`. |
| `app/src/engine.ts` | TypeScript port of the engine, plus the slab check, the time-of-use check and the peak-window lookup. Money is held as whole paise. |
| `app/src/billparse.ts` | Turns recognised text into bill fields: both layouts, meter rows, late tiers, bill history, and the merge of several readings. |
| `app/src/ocr.ts` | Prepares the photo (two clean copies) and runs the on-device text reader. `scripts/copy_ocr_assets.mjs` copies the reader and English data (about 11 MB, git-ignored) into `public/ocr/` before dev and build. |
| `app/src/main.ts` | The calculator page: form, validation, results, summary card, share button. |
| `app/src/i18n.ts` | English and Urdu text for the calculator. A test checks both have the same keys and placeholders. |
| `app/src/architecture.ts`, `arch-content.ts`, `arch.css` | The "How it works" page and its English and Urdu text. |
| `app/src/share.ts`, `inputs.ts`, `theme.ts` | Share picture, amount and date input handling, the theme switch. |
| `app/public/sw.js` | Offline cache, network-first so updated rates show at once. Bump its version when the app shell changes. |
| `DATA_REQUESTS.md` | What the data work needs from you. |
| `IMPROVEMENTS.md` | What is done and what is still needed, in priority order. |

## Why it is built this way

- **Static data, no server.** The data changes monthly or quarterly, so versioned CSV files reviewed by a person beat live scraping. A wrong rate costs more trust than a stale one.
- **Source on every number.** Each rate links to a `source_document` row and a page, and the app shows both next to the result.
- **Reconcile or refuse.** If the buckets do not add up to the amount payable within Rs 1, the engine raises an error and the app asks for a recheck instead of showing a wrong split.
- **Unmapped lines stay visible.** Lines we cannot classify go to an `unmapped` bucket, never guessed or merged out of sight.
- **Bills stay on the phone.** The engine and the photo reader run on the device. Only the language and theme choice are saved, on that device.
- **Units are cumulative.** A bill is priced on the total units (normal plus peak). The app leads with the total and keeps the peak / normal split optional.
- **Photo reading is checked, not trusted.** Several readings are merged and amounts that cannot all be true together are discarded. The values always go into the form for the user to review.
- **Accessible colours.** Chart colours are at least 3:1 against their background in light and dark. Colour is never the only signal.

## Unconfirmed rules (inferred, not verified)

These came from one or two sample bills. Treat results that depend on them with care and check them on more real bills.

- A household that goes over 200 units pays its total-units slab rate on all units.
- The bill rounds the current-bill subtotal and the fuel-adjustment group up to the next rupee.
- NEPRA's average capacity, energy, transmission and distribution shares are applied to each slab as a modelling assumption.
- The seasonal peak hours (Dec to Feb 5 to 9 pm, Mar to May 6 to 10 pm, Jun to Aug 7 to 11 pm, Sep to Nov 6 to 10 pm) come from a NEPRA decision about PESCO and need confirming on an IESCO notice.
- Time-of-use rates are from the Feb 2026 guide. Rates for July to December 2026 were not found.
- The Urdu text needs a native-speaker review.

## Run the tests

```
python -m unittest discover -s tests     # engine, from the project folder
cd app && npm test                       # app: engine port, parser, inputs, i18n, page text
```
