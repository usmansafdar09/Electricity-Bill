# Guide: what we built and how it works, end to end

This guide is for anyone who has to run, change, check or explain the project "Where did my electricity bill go?". The README is the short reference. This file is the long version: what exists, why, how a bill travels through it, and what is still unconfirmed.

## 1. In one paragraph

Pakistani households get one electricity bill with a few printed lines. The bill does not say how much of the money pays for generation capacity, for fuel, for the wires, for taxes or for the circular-debt surcharge. The app takes the amounts from one **IESCO** bill (typed in, or read from a photo on the phone) and splits the total into **capacity, energy, delivery, adjustments, taxes and surcharge**. Everything runs in the browser. There is no server, no account and no upload. The rates come from published NEPRA and IESCO documents, stored as CSV files that a person reviewed.

Scope for now: **IESCO only**, residential first (A-1), with an ordinary meter or a time-of-use (peak and off-peak) meter.

## 2. What is a real number and what is an estimate

This is the most important idea in the project. Read it before anything else.

| Group | Where the number comes from | How sure we are |
| --- | --- | --- |
| Adjustments (FPA / FFCA, QTA) | Printed on the bill | Exact |
| Taxes and fees (duty, GST, TV fee, and so on) | Printed on the bill | Exact |
| Circular-debt surcharge (F.C. surcharge) | Printed on the bill | Exact |
| Capacity, energy, delivery | **Not printed.** The bill has one "cost of electricity" line. We split it with NEPRA's average shares for IESCO | **Estimate** |

The estimate uses NEPRA's CY2026 determination for IESCO (page 10): capacity Rs 14.3259, energy Rs 8.7861, transmission Rs 1.7993 and distribution margin Rs 3.2867 per unit. Transmission plus distribution is called **delivery** (about Rs 5.09). The shares are therefore about 50.8 % capacity, 31.2 % energy and 18.0 % delivery. They are averages for all consumers, applied to every slab. The app says so on screen, next to the numbers.

## 3. The journey of one bill

```
photo or typed amounts
        |
        v
  [1] read and clean the inputs      (OCR on the phone, or the form)
        |
        v
  [2] check the inputs are sane      (numbers, signs, size, date)
        |
        v
  [3] look up the rates for the bill date     (data.json, built from CSV)
        |
        v
  [4] split the cost of electricity into capacity / energy / delivery
        |
        v
  [5] add the printed groups, check it adds up to the amount payable
        |           \
        |            -> does not add up: refuse and say what to recheck
        v
  [6] show the result, the checks, the sources, and the optional share picture
```

### Worked example (the watchdog's sample bill)

A sample bill with a cost of electricity of Rs 10,033 and 393 units:

1. **Split the cost of electricity** by the component shares:
   capacity Rs 5,097.23, energy Rs 3,126.14, delivery Rs 1,809.63. These three add back to Rs 10,033.00 exactly; the last part takes any rounding remainder.
2. **Add the printed groups:**
   adjustments Rs 266.67 + Rs 1,262.16 = Rs 1,528.83;
   taxes Rs 169 + 2,334 + 46 + 4 + 35 = Rs 2,588.00;
   surcharge Rs 1,501.26.
3. **Total of all buckets:** Rs 15,651.09.
4. **Model the bill's round-up.** IESCO rounds two sub-totals up to the next rupee: the current bill, and the fuel-adjustment group (FPA with its GST and duty). Here the group is 266.67 + 46 + 4 = Rs 316.67, which becomes Rs 317, and the rest, Rs 15,334.42, becomes Rs 15,335. Expected payable: Rs 15,652.
5. **Reconcile.** The bill says Rs 15,652, the gap is 0, so the split is shown. If the gap were more than Rs 1 the app would stop and ask the user to recheck an entry.
6. **Rs 100 grid.** The shares are turned into 100 squares with the largest-remainder method, so the squares always add to exactly 100. A credit (negative amount) counts as zero squares.
7. **Rate check** (see section 6): 393 units fall in the 301 to 400 slab at Rs 36.46, so the guide implies Rs 14,328.78. The sample's Rs 10,033 differs, and the app says "Differs from the guide" as a prompt to recheck, not as an accusation.

## 4. The pieces

### 4.1 Data (`data/`)

| File | What it holds |
| --- | --- |
| `data/raw/` | The original documents, never edited: the IESCO tariff guide, the NEPRA IESCO rebasing determination. `data/raw/bills/` is for sample bills and is **git-ignored**. |
| `data/schema/` | CSV headers for each table. |
| `data/reference/tariff_component_iesco_cy2026.csv` | The four NEPRA CY2026 component rates, each with a source document id and page. |
| `data/reference/iesco_retail_tariff_2026-02.csv` | The Feb 2026 retail tariff: residential slabs for protected and unprotected consumers, the time-of-use row (off-peak Rs 34.53, peak Rs 46.85, fixed Rs 675 per kW per month), pre-paid, and commercial rows. Has a `source_page` column. |
| `data/reference/tou_peak_hours.csv` | Seasonal peak windows: Dec to Feb 17:00 to 21:00, Mar to May 18:00 to 22:00, Jun to Aug 19:00 to 23:00, Sep to Nov 18:00 to 22:00. Each row has a caveat. |
| `data/reference/source_document.csv` | One row per document (publisher, title, URL, retrieved date, local path, checksum column). Every rate points to a row here. |

Why CSV and not a live feed: rates change monthly or quarterly. A person-reviewed, versioned file is safer than scraping. A wrong rate costs more trust than a slightly old one.

### 4.2 Reference engine in Python (`engine/`, `tests/`)

- `split.py`: `apportion_energy_charge`, `split_bill`, `ReconcileError`. Money is `Decimal`.
- `components.py`: loads the NEPRA component shares for a bill date.
- `expected_charge.py`: finds the slab for a number of units and compares the guide's rate with the billed cost.
- `tests/`: 19 unit tests and one format-sample fixture with identifiers removed.

The Python engine is the reference. The TypeScript engine is a port of it, and both are tested.

### 4.3 The data build (`app/scripts/build_data.py`)

Reads the CSVs, stops if a row is broken, and writes one file, `app/public/data.json`. The app reads only that file, so there is no database. Rates are kept as text to avoid float noise. Each rate keeps its source id and page, and the peak windows keep their source and caveat.

### 4.4 The app (`app/`)

A PWA built with Vite and strict TypeScript. No backend. Money is held as whole paise (integers).

| File | Job |
| --- | --- |
| `src/engine.ts` | The TypeScript engine: `componentRates`, `apportion`, `splitBill`, `checkCostOfElectricity`, `checkTouCharge`, `peakWindowFor`, `mismatchHints`, `rupeeHundred`. |
| `src/billparse.ts` | Turns recognised text into bill fields (the 2023 layout and the 2026 online layout), meter rows, late-payment tiers, the 12-month history, and merges several readings of one photo. |
| `src/ocr.ts` | Prepares the photo and runs on-device text recognition: PaddleOCR first, then Tesseract (tesseract.js) if the amounts are incomplete. |
| `src/paddle.ts` | The PaddleOCR runner: finds text boxes, reads each one, and rebuilds the table rows. Runs with onnxruntime-web. |
| `src/inputs.ts` | Amount and date input handling: live thousands separators, validation (required, numeric, negative, too big). |
| `src/main.ts` | The calculator page: form, results, summary card, checks, sources card, share button. |
| `src/i18n.ts` | English and Urdu text. A test checks that both languages have the same keys and the same placeholders. |
| `src/share.ts` | Draws the share picture and shares or downloads it. |
| `src/theme.ts` | System, light and dark theme, and the browser bar colour. |
| `src/architecture.ts`, `arch-content.ts`, `arch.css` | The "How it works" page with English and Urdu text. |
| `public/sw.js` | The service worker (offline cache). |
| `public/manifest.webmanifest`, icons | Makes the app installable. |

## 5. Reading a bill from a photo

1. The user picks a photo. It is read **on the phone**. The text-recognition engines, their models and the WebAssembly runtime are served from the app itself (`public/ocr/`, about 45 MB, git-ignored and copied by `scripts/copy_ocr_assets.mjs`), not from a third party. They are loaded only when someone uploads a photo, and kept in the browser cache after the first download (about 25 MB of it is PaddleOCR) so later reads need no download and work offline.
2. `ocr.ts` first reads the photo with **PaddleOCR** (open-source PP-OCRv4 models, run with onnxruntime-web). It is much better than Tesseract on phone photos and screenshots. A clear photo usually stops here once the amounts, the past-months table and the late amounts are all in. If not, `ocr.ts` enlarges or reduces the photo to a good reading width and makes **two clean copies** for Tesseract: one with a local (adaptive) black-and-white threshold that copes with shadows and coloured table backgrounds, and one plain contrast-stretched grey copy.
3. Each copy is read, and each reading is parsed by `parseBill`. The results are merged by `mergeParsed`. Amounts that cannot all be true together are discarded.
4. The values go into the form. **The user always reviews them.** Name, address and ID numbers are never read into the form or saved.
5. The photo and the recognised text are never uploaded or stored.

If a field is missed (for example the current month's units), the user types it. The photo path is a convenience, not the source of truth.

## 6. The checks

### 6.1 Reconcile or refuse

If the buckets do not add up to the amount payable within Rs 1 (after the modelled round-up), the app raises `ReconcileError` and shows hints instead of a wrong split:

- the lines are **short** of the bill: a line may be missing;
- the lines are **above** the bill: a line may be entered twice (the app names a line whose value equals the difference);
- the payable looks like the **after-due-date** amount (the late surcharge is roughly 3 to 15 %).

Lines the app cannot classify go to a visible **unmapped** bucket. They are never guessed and never hidden.

**A way forward, never a dead end.** The engine still raises `ReconcileError`, but the screen does not stop there:

- a small gap (at most Rs 10 and at most 0.5 % of the amount payable, see `isSmallGap`) is almost always a misread digit, so the split is shown at once with a yellow note saying how far apart the figures were;
- a bigger gap shows a plain-language message, the hints above, and a **Show the split anyway** button;
- in both cases the difference is counted in the visible **Other lines** group, and the note stays above the result, so a wrong entry is never hidden. The split is never silently adjusted.

### 6.2 Slab-rate check (ordinary meter)

The "cost of electricity" on the bill is one rate times all units. The guide lists a rate per slab. For an unprotected consumer the app picks the slab holding the **total** units and applies that rate to **all** units, then compares it with the billed cost. A difference means "recheck the bill month, the protected status and the units". It is a prompt, not proof of a billing error. Fixed charges and protected-consumer rules are not checked.

### 6.3 Time-of-use check

For a time-of-use meter the user can enter normal (off-peak) units and peak units. The app prices them at the guide's off-peak and peak rates, subtracts that from the billed cost, and treats what is left as the fixed charge. It then works out the implied sanctioned load (left-over divided by Rs 675 per kW). The result is "consistent" when the left-over is not negative, the load is between 0.5 and 30 kW and it is close to a half-kilowatt step. Otherwise it says "check". The season's peak hours are shown, with an amber "not yet confirmed" pill.

Units are **cumulative**: a bill is priced on total units (normal plus peak). The app leads with the total and keeps the peak and normal split as an optional step.

## 7. What the user sees

- A hero with language and theme switches and a small animated line of pylons.
- **Upload first.** The first screen is the photo or PDF button. After a read there is a short summary and one "Explain my bill" button, and the breakdown drops down under it.
- The boxes (your bill, adjustments, taxes and fees, surcharge and other) are folded under "Or type the amounts". They open by themselves when a figure is missing or not backed up.
- For a bill newer than the latest NEPRA rates held, those rates are used and the result says so.
- Beside it (or below on a phone) the result: ring chart, "Where does your Rs 100 go?" grid, Rs per unit, the rate check card, then one card per bucket with a "What is this?" explanation.
- A **summary** in plain words: total units, comparison with the 12-month average, a month-by-month units bar chart (each bar labelled, the current month highlighted, a dashed average line), the pay-by date and the late amount.
- A **sources card**: the as-of line, which numbers are estimated and which are printed, and a document and page for each source.
- **Share picture**: the split drawn as an image without name, address or numbers from the bill, shared or downloaded.
- **English and Urdu** (right-to-left, Western digits in both), light theme by default, dark or system on request. Both choices are saved on the device and applied before the first paint, so there is no flash.
- A **"How it works" page** (`architecture.html`): the pipeline, where things run, three flows (type a bill, photo, rate change), the source documents, the rules the app follows and what is not confirmed.

## 8. Privacy and honesty rules

- Bills stay on the phone. The engine and the photo reader run on the device. Only the language and theme are saved, on that device.
- No name, address, consumer ID, reference or meter number is read, stored, shared or used in code, tests or fixtures. Tests use synthetic numbers.
- Every rate has a source (document and page) shown in the app.
- The app labels what is estimated and what is printed.
- It refuses to show a split that does not add up.
- Check results are written as prompts to recheck, not accusations.
- The app says "Not an official IESCO app" in a banner and in the footer.

## 9. Offline and updates

`public/sw.js` caches the app shell and `data.json`. It is **network-first with a cache fallback**, so updated rates show at once when online and the app still opens offline. The cache name (`bill-split-vNN`) must be bumped whenever the shell changes, otherwise installed copies keep the old files. The current version is `bill-split-v28`. The shell list includes `architecture.html`.

## 9a. The watchdog: noticing change and breakage

The app is a snapshot: the rates are a file, and the file ages. The watchdog (`watchdog/`, with two GitHub workflows) is the part that notices when the snapshot is stale or the app is broken. Full alert table and runbook: `watchdog/README.md`.

**Three sensors**

1. **Source watch** (`sources.py`, config in `sources.json`): fetches IESCO's tariff guide page and NEPRA's news and home pages. For the tariff page it checks that every slab rate in our CSV is still printed there and fingerprints the tariff rows; for news pages it lists each *new* item matching a keyword. IESCO, determination, rebasing, tariff, time-of-use and surcharge items raise a warning; routine monthly or quarterly fuel adjustments are listed as information only (they are printed on the bill, so the app needs no change). The first run records a baseline and stays quiet.
2. **Data health** (`health.py`): `data.json` exists and has every section; it equals what the CSV files build today; the NEPRA component rates cover today and do not run out within 45 days; the retail tariff is not over 180 days old; the rates are plausible; and the Python engine reconciles a known bill using the shipped rates.
3. **Smoke test** (`smoke.py`): a real browser, driven by Playwright, uses a fresh build and the live site: every file both pages load is served, `data.json` parses, the OCR engine files exist, a typed sample bill produces a split, Urdu makes the page right-to-left, the How it works page renders, there are no script errors, the service worker activates and has cached the app shell, and the deployed cache version matches the repo.

**Alarm.** `notify.py` opens one GitHub issue per problem (labelled `watchdog`), adds a comment only if the detail changed, closes a health issue by itself when the check passes again, and leaves "something changed at the source" issues open for a person to review. An optional webhook posts a short message to Slack or Discord.

**Schedule.** `watchdog.yml` runs four times a day and by hand; `ci.yml` runs the tests, the build and the smoke test on every push. `deploy.yml` publishes to GitHub Pages and then smoke-tests the live site. All three live in `watchdog/workflows/` and must be copied to `.github/workflows/` for GitHub to run them.

**Why from the outside.** The app promises that nothing leaves the phone, so there is no error reporting from users. A synthetic user finds breakage instead.

**What it cannot do.** It tells you a page changed, not what a new document means. A person reads it and updates the CSV. It does not parse regulator PDFs on its own, because a wrong automatic rate is worse than a late one.

**Already found.** On the first run it reports that the NEPRA component rates in the data end on 31 Dec 2026 (after which the app carries them forward to later bills and says so on screen) and that the Feb 2026 tariff guide is the newest one we hold.

## 10. How to run, test and update

Run from a normal local drive (`npm install` can fail on a network or mounted drive).

```
# Python reference engine (from the project folder)
python -m unittest discover -s tests       # engine and watchdog

# App (from the app folder)
npm install
npm run data       # rebuild public/data.json from data/reference/
npm run dev        # local development
npm test           # 47 tests: engine port, parser, inputs, i18n, page text
npm run build      # type-check, then build to dist/
```

To publish, put the contents of `app/dist/` on any static host that serves HTTPS (the service worker and camera access need it).

### Changing a rate or adding a month

1. Put the new document in `data/raw/` and add a row to `source_document.csv` (with the retrieved date).
2. Edit the matching CSV in `data/reference/` and set `source_document_id` and the page.
3. `npm run data`, then `python -m unittest discover -s tests` and `npm test`.
4. Bump the cache version in `app/public/sw.js`.
5. Open the app, try one real bill, and check the sources card.

## 11. What we did, in order

1. **Research.** Looked into the "hidden numbers" in Pakistani electricity bills and wrote the problem statement and scope (a Claude Doc exists for it; it has not been updated with the later findings).
2. **Scope decision.** IESCO only, using the sample bills and the IESCO tariff guide the user provided. Other DISCOs wait for their own documents.
3. **Data.** Organised `data/` into raw, schema and reference, and filled the NEPRA component table and the Feb 2026 tariff table. Checked the IESCO and NEPRA sites for the documents.
4. **Engine.** Wrote the Python split engine with reconcile-or-refuse, the round-up model, the slab check and tests, then ported it to TypeScript.
5. **App.** Built the PWA and gave it an IESCO-style look, a side-by-side layout (split on the right, form on the left), dark, light and system themes, and a notice that the app is not official.
6. **Plain-language help** in English and Urdu with right-to-left layout, "What is this?" cards, a Rs 100 grid and a share-as-image button.
7. **Input handling and accessibility.** Live number formatting, clear validation messages, a text alternative for the chart, contrast checks on the chart colours, keyboard order and larger tap targets.
8. **Photo reading.** Every photo is first scaled to one fixed width (1600 px for PaddleOCR, 2200 px for Tesseract; small screenshots are enlarged, camera photos reduced, so a phone photo and a website image reach the readers at the same size; the widths were picked by testing). On-device OCR: PaddleOCR first, then up to five Tesseract passes (thresholded, plain, sparse with lines rebuilt from word positions, then a sharpened copy) only if needed, merged, stopping early once the amounts add up; a new photo clears everything the last one filled in, including the time-of-use choice; amounts the photo lost are recovered from the bill's own sums; the result fills the form for review. Support for the 2023 layout and the 2026 online layout (net charges, taxes as one line, FFCA, grand total).
   **"Check what we read" card.** After a photo, the app shows which figures the bill's own numbers back up, so a person knows where to look. Units are checked against the bill's 12-month table for the same month (or, failing that, the tariff guide). The amount payable is checked against the printed late-payment amounts (payable + late surcharge = after-due amount). The charges are checked by adding them up against the amount payable (`linesGap` in `engine.ts`, the same sum the split uses). A tick means another figure on the bill agrees; "Please check" means nothing agrees or something disagrees, and the box is highlighted in amber until the person edits it. Nothing is guessed: when a figure cannot be backed up, the card says so. The person's photo is kept in the page's memory only, behind a "Show my photo to compare" toggle with a "Remove my photo" button, and is never uploaded. A poor read adds a short "For a clearer photo" list.
9. **Bill summary.** Total units, 12-month average, late amount and pay-by date; the peak and normal split as an optional step after the user pointed out that units on a bill are cumulative.
10. **Landing animation** (simple, then more creative, then the corner circles removed).
11. **Time-of-use.** Fetched the seasonal peak hours from a NEPRA decision (about PESCO, so marked unconfirmed for IESCO), added the peak and off-peak units, the rate check with an implied fixed charge, and the season's peak window.
12. **Removed the read-aloud feature** on request.
13. **Monthly units bar chart** improved: unit labels, highlighted current month, dashed average line, note.
14. **"How it works" page** with the pipeline, a three-lane "where things run" diagram, three flow cards, live data tiles, rules and what is not confirmed, in English and Urdu.
15. **Docs.** README and IMPROVEMENTS rewritten to match the app.
16. **Review plan** for the unprotected-slab and protected / Life Line rules (an expert brief, a validation set of real bills, a rules table with a status per rule). A plan only, not built.
17. **Sources card** in the app: as-of date, estimated versus printed, and document and page for each source. Added the `source_page` column, source row 9 and the peak-hours source link.
18. **Layout fixes**: hero text aligned with the cards, the phone header wrapping, the share row, the per-unit note, the Rs 100 key width, and number direction in Urdu lines.
19. **Palette experiment.** The "Fiery Ocean" palette was applied and then **fully reverted** on request. The blue palette is current.
20. **Housekeeping.** The README on the PC was overwritten by a placeholder when a repository was set up; the full README was restored.
21. **README upgrade.** An animated banner (`docs/landing.svg`) and system thinking and system design maps (iceberg, money and rules, feedback loops, context and layers, sequence and states, design mapping), drawn as Mermaid diagrams.
22. **Watchdog.** Source watch for IESCO and NEPRA, data health checks, a browser smoke test of the build and the live site, GitHub issue alerts, two workflows and 23 tests.

## 12. What is not confirmed yet

These came from one or two sample bills. Treat results that depend on them with care.

- **Unprotected slab rule.** The idea that a household over 200 units pays its total-units slab rate on all units is inferred from one bill and the guide's note that only protected consumers get one previous slab's benefit. The guide's notes also say Life Line consumers get no slab benefit, and give a minimum monthly charge (Rs 75 single-phase, Rs 150 three-phase) where no fixed charge applies. None of this is implemented. What "one previous slab" means, and who counts as protected (reported as 200 units or less in each of the last six months, from news coverage only), are unconfirmed.
- **Round-up.** Rounding the current bill and the fuel-adjustment group up to the next rupee is inferred from one bill.
- **Average shares.** NEPRA's average shares are applied to every slab as a modelling assumption.
- **Peak hours.** The seasonal windows come from a NEPRA decision about PESCO. Confirm them on an IESCO notice.
- **Rates in force.** The Feb 2026 guide rates are used. Rates for July to December 2026 were not found.
- **Urdu text** needs a native-speaker review.
- **Photo reading** was not re-tested end to end after the latest changes; on the test photo the current month's units were missed.
- **Fixed charges** and protected-consumer eligibility are not checked.

## 13. Open items and next steps

- Draft the expert brief and a `billing_rules.csv` (one row per rule, with a status) and have a power-sector reviewer confirm the slab, protected and Life Line rules. Suggest "protected" status from the parsed 12-month history.
- Get at least five real 2026 bills across different slabs (one under 200 units, one well above it, one time-of-use, one commercial) into `data/raw/bills/` with identifiers removed, and test the split and the checks on them.
- Add a short "estimated from NEPRA averages" note to the share picture.
- Confirm the peak hours on an IESCO notice and add the missing rates for July to December 2026.
- Fill in the checksum column in `source_document.csv`.
- Confirm that the use of the IESCO name is acceptable.
- Native Urdu review.
- Update the scope Claude Doc with the later findings.

The full, prioritised list is in `IMPROVEMENTS.md`. What the data work needs from a person is in `DATA_REQUESTS.md`.

## 14. Where to look when something is wrong

| Symptom | Look at |
| --- | --- |
| "Lines add up to X but the bill says Y" | The hints under the message. Check for a missing or doubled line, or the after-due-date amount. |
| A bucket looks too big or too small | It is an estimate from NEPRA averages. See section 2. |
| "Differs from the guide" | Check the bill month, protected status and units. See section 6.2. |
| Photo read the wrong number | Fix it in the form. The photo path never overrides the user. |
| App shows old rates | Bump the cache version in `sw.js`, rebuild, reload twice. |
| A new rate does not show | Did you run `npm run data`? |
| Urdu line shows numbers reversed | Wrap them with the `ltr()` helper in `main.ts`. |
