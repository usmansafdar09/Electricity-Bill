<p align="center">
  <img src="docs/landing.svg" alt="Animated banner: current travels from a power plant along three pylons to a home, and a bar splits one bill into capacity, energy, delivery, adjustments, taxes and surcharge." width="100%">
</p>

# Where did my electricity bill go?

<p align="center">
  <a href="https://usmansafdar09.github.io/Electricity-Bill/"><b>Open the live app: usmansafdar09.github.io/Electricity-Bill</b></a><br>
  <sub>Works on a phone or computer, in English and Urdu. Nothing you enter or photograph leaves your device.</sub>
</p>

A free Urdu and English calculator that splits one household electricity bill into **capacity, energy, delivery, adjustments, taxes and the circular-debt surcharge**. It covers **IESCO only**. It is an independent tool, not an official IESCO app. The full problem statement and scope live in the project doc, and the long, step-by-step version of this page is [`GUIDE.md`](GUIDE.md).

> **The one idea to keep in mind.** Adjustments, taxes and the surcharge are *printed* on your bill, so they are exact. Capacity, energy and delivery are *not* printed: they are an **estimate** made by splitting the "cost of electricity" with NEPRA's average shares for IESCO. The app says this on screen, with a source for every number.

## Contents

1. [What the app does](#what-the-app-does)
2. [See the system](#see-the-system) (system thinking and system design maps)
3. [Watchdog](#watchdog)
4. [Layout](#layout)
5. [Why it is built this way](#why-it-is-built-this-way)
6. [Unconfirmed rules](#unconfirmed-rules-inferred-not-verified)
7. [Run the tests](#run-the-tests)

## How you use it

1. **Choose a photo or PDF of your bill.** It is read on your phone.
2. **Read the short summary:** units used, how that compares with your average, what to pay and by when.
3. **Tap "Explain my bill".** The breakdown drops down: ring chart, "Where does your Rs 100 go?", your units month by month, the rate check, what each charge means and where every number comes from.

**If something cannot be confirmed** (a figure not read, or one the rest of the bill does not back up), the boxes open by themselves with the doubtful ones highlighted. You correct them and tap the same button. **No photo?** Tap "Or type the amounts" and fill the boxes.

## What the app does

- **Explains a bill** from a photo, a PDF or the figures you type. Works for ordinary meters and for time-of-use (peak and off-peak) meters. Splits the total into groups and shows the Rs-per-unit cost.
- **Reads a bill photo on the phone** (PaddleOCR first, then up to five Tesseract passes only if the amounts do not add up; readings are merged) and fills the boxes. A **Check what we read** card then ticks the figures that other numbers on the bill back up (units against the 12-month table, payable against the late amounts, charges adding up to the payable) and highlights the rest, with the photo one tap away to compare. It handles the 2023 layout and the 2026 online layout (net charges, taxes as one line, FFCA, grand total). The photo and the recognised text are never uploaded or stored.
- **Sums up the bill in plain words**: total units, comparison with the 12-month average, the pay-by date and the late amount. The peak and normal split is one tap away, and shows the season's peak hours. The month-by-month units chart is part of the breakdown.
- **Says what is estimated**: a card under the results marks each group as estimated or printed, shows the rates' as-of dates and links the document and page behind each number.
- **Keeps working when the year turns**: NEPRA publishes new rates when it decides them. For a bill newer than the rates in the app, the latest ones are used for the estimate and the result says so.
- **Checks the rate**: for an ordinary meter, whether the cost of electricity matches the slab rate for the units. For a time-of-use meter, whether the cost matches the guide's peak and off-peak rates plus a plausible fixed charge.
- **Shares a picture** of the split with name, address and numbers left out.
- **English and Urdu** (right-to-left), light theme by default (dark and system are one tap away), works offline after the first visit.
- **A "How it works" page** (`architecture.html`, linked from the footer): the pipeline, what runs where, the three flows, the source documents and what is not yet confirmed, in plain words with no file or tool names.

## See the system

The code is small. The *system* around it is not: a household, a distribution company, a regulator, a government and a set of published documents all shape one number on a bill. These maps show that system from seven angles. Each answers a different question.

| Map | Question it answers |
| --- | --- |
| [1. Iceberg](#1-the-iceberg-what-is-under-the-bill) | Why is a bill so hard to understand? |
| [2. Money and rules map](#2-the-money-and-rules-map-who-sets-what-on-the-bill) | Who decides each line on the bill? |
| [3. Feedback loops](#3-feedback-loops-why-the-design-protects-trust) | What keeps the app trustworthy over time? |
| [4. Context and layers](#4-context-and-layers-where-things-run-and-where-trust-stops) | What runs where, and what never leaves the phone? |
| [5. One bill, end to end](#5-one-bill-end-to-end-sequence-and-states) | What happens between the photo and the result? |
| [6. Design mapping](#6-design-mapping-need-decision-code) | Which need led to which decision and which file? |
| [7. The watchdog](#7-the-watchdog-closing-the-loop) | How do we find out when the world changes or the app breaks? |

### 1. The iceberg: what is under the bill

System thinkers look below the event. A bill that "feels too high" is only the top.

```mermaid
flowchart TB
    E["EVENT (what you see)<br/>My bill is high and I do not know why"]
    P["PATTERNS (what repeats)<br/>Bills jump in summer, jump again past a slab, carry lines nobody explains"]
    S["STRUCTURES (what produces the pattern)<br/>Slab tariffs, monthly fuel adjustments, quarterly adjustments,<br/>taxes, a per-unit circular-debt surcharge"]
    M["MENTAL MODELS (what people believe)<br/>The bill is one number. Nobody can check it. It is somebody else's job."]
    A["THIS APP'S MOVE<br/>Make the structure visible: split the number, label estimate vs printed,<br/>show the source, refuse to show a split that does not add up"]
    E --> P --> S --> M
    M -.->|"change the model, not just the number"| A
    A -.->|"people see the structure"| S
    style E fill:#fdecec,stroke:#d62d2d,color:#14202e
    style A fill:#e3f4ea,stroke:#1b6b3a,color:#14202e
```

### 2. The money and rules map: who sets what on the bill

Each line on a bill has an owner. The app reads what is printed and estimates the rest.

```mermaid
flowchart LR
    HH["Household<br/>pays one bill"]
    DISCO["IESCO<br/>issues the bill"]
    NEPRA["NEPRA<br/>regulator"]
    GOV["Government<br/>taxes and surcharge"]
    subgraph BILL["Lines on the bill"]
        COE["Cost of electricity<br/>units x slab rate"]
        ADJ["Adjustments<br/>FPA / FFCA, QTA"]
        TAX["Taxes and fees<br/>duty, GST, TV fee"]
        SUR["Circular-debt surcharge<br/>F.C. surcharge"]
    end
    HH -->|"pays"| DISCO
    DISCO --> BILL
    NEPRA -->|"approves tariff and slab rates"| COE
    NEPRA -->|"decides monthly and quarterly adjustments"| ADJ
    GOV -->|"sets"| TAX
    GOV -->|"sets per-unit rate"| SUR
    COE ==>|"ESTIMATED by this app<br/>NEPRA average shares"| EST["Capacity 50.8% | Energy 31.2% | Delivery 18.0%"]
    ADJ -->|"read as printed"| PR["Exact"]
    TAX -->|"read as printed"| PR
    SUR -->|"read as printed"| PR
    style EST fill:#fff3d6,stroke:#b7791f,color:#14202e
    style PR fill:#e3f4ea,stroke:#1b6b3a,color:#14202e
```

The shares come from NEPRA's CY2026 determination for IESCO (page 10): capacity Rs 14.3259, energy Rs 8.7861, transmission Rs 1.7993 and distribution margin Rs 3.2867 per unit. Transmission plus distribution is called **delivery**.

### 3. Feedback loops: why the design protects trust

A tool like this lives or dies on trust. These loops explain the rules in the code. In a causal loop, `+` means "more of this gives more of that" and `-` means "more of this gives less".

```mermaid
flowchart LR
    subgraph R1["R1: trust grows (reinforcing)"]
        direction LR
        a1["Source and page<br/>shown on every number"] -->|"+"| a2["Trust in the split"]
        a2 -->|"+"| a3["More people check<br/>their own bill"]
        a3 -->|"+"| a4["More real bills reveal<br/>wrong rules early"]
        a4 -->|"+"| a1
    end
    subgraph B1["B1: errors are contained (balancing)"]
        direction LR
        b1["Wrong entry<br/>or misread photo"] -->|"+"| b2["Gap between lines<br/>and amount payable"]
        b2 -->|"+"| b3["Reconcile-or-refuse<br/>stops the split"]
        b3 -->|"-"| b1
    end
    subgraph B2["B2: stale rates are caught (balancing)"]
        direction LR
        c1["Time passes"] -->|"+"| c2["Rates go stale"]
        c2 -->|"+"| c3["As-of date, rate check<br/>and the watchdog"]
        c3 -->|"+"| c4["Person reviews and<br/>updates the CSV"]
        c4 -->|"-"| c2
    end
```

| Loop | In plain words | Where it lives |
| --- | --- | --- |
| **R1 trust** | Show the source, people trust it, more people compare their bills, more wrong rules are found early. | The sources card (`main.ts`), `source_document.csv`, the "How it works" page. |
| **B1 errors** | A wrong entry makes the lines disagree with the amount payable. The app refuses to draw a split and gives hints (a missing line, a doubled line, an after-due-date amount). | `splitBill` in `engine.ts` and `split.py`, `mismatchHints`. |
| **B2 staleness** | Rates age. The as-of date, the "Differs from the guide" prompt and the watchdog make ageing visible, so a person updates the data. | `data/reference/*.csv`, the cache version in `sw.js`, the rate check. |

**Delay and risk.** The slowest part of the system is human review of the rules, so the app labels unconfirmed rules instead of hiding them (see [Unconfirmed rules](#unconfirmed-rules-inferred-not-verified)).

### 4. Context and layers: where things run, and where trust stops

```mermaid
flowchart TB
    subgraph OUT["OUTSIDE: published by others"]
        D1["NEPRA determination<br/>IESCO CY2026"]
        D2["IESCO tariff guide<br/>Feb 2026"]
        D3["NEPRA decision<br/>peak hours"]
    end
    subgraph REPO["OUR REPO: reviewed by a person"]
        RAW["data/raw<br/>original PDFs, never edited"]
        REF["data/reference<br/>CSV tables with source id and page"]
        BUILD["build_data.py<br/>stops on a broken row"]
        JSON["data.json<br/>the only file the app reads"]
    end
    subgraph PHONE["YOUR PHONE: nothing leaves this box"]
        OCR["On-device text reader<br/>photo is never uploaded"]
        ENG["Engine<br/>split, reconcile, checks"]
        UI["Calculator, summary, sources card,<br/>share picture, How it works page"]
        SW["Service worker<br/>offline cache"]
    end
    D1 --> RAW
    D2 --> RAW
    D3 --> RAW
    RAW --> REF --> BUILD --> JSON
    JSON -->|"shipped as a static file"| ENG
    OCR --> ENG --> UI
    JSON --> SW --> UI
    style PHONE fill:#e8f1fa,stroke:#1060b0,color:#14202e
    style REPO fill:#f1f5f9,stroke:#7a8896,color:#14202e
    style OUT fill:#fff3d6,stroke:#b7791f,color:#14202e
```

**Boundaries to remember**

- Left of the phone box, every number has a person who checked it and a document it came from.
- Inside the phone box, there is no server, no account and no upload. Only the language and theme choice are saved, on that device.
- The only thing that crosses into the phone box is a static file, `data.json`.

### 5. One bill, end to end: sequence and states

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant UI as Calculator page
    participant OCR as On-device reader
    participant ENG as Engine
    participant DATA as data.json
    U->>UI: Choose a photo or PDF (or type the amounts)
    UI->>OCR: Cleaned copies of the photo
    OCR-->>UI: Readings, merged, impossible amounts dropped
    UI-->>U: Short summary in plain words
    alt every figure is backed up by the bill
        UI-->>U: One button, boxes stay folded
    else something is missing or doubtful
        UI-->>U: Boxes open, doubtful ones highlighted
        U->>UI: Correct them
    end
    U->>UI: Explain my bill
    UI->>ENG: Amounts in paise, bill date, units
    ENG->>DATA: Component rates for that date
    DATA-->>ENG: Capacity, energy, delivery rates (with source)
    ENG->>ENG: Split cost of electricity, add printed groups, model the rupee round-up
    alt lines add up to the amount payable (within Rs 1)
        ENG-->>UI: Split + rounding
        UI-->>U: Ring, Rs 100 grid, units chart, checks, sources card
    else gap larger than Rs 1
        ENG-->>UI: ReconcileError + hints
        UI-->>U: Recheck an entry (no split shown)
    end
```

The result passes through a small set of states. Each state has one clear exit, so the user is never left with a wrong picture.

```mermaid
stateDiagram-v2
    [*] --> Entered
    Entered --> Invalid: empty, not a number, negative, too big
    Invalid --> Entered: user fixes the field
    Entered --> Reconciled: lines match payable (within Rs 1)
    Entered --> Refused: lines do not match payable
    Refused --> Entered: user follows a hint
    Reconciled --> RateOK: guide rate matches the bill
    Reconciled --> RateDiffers: differs from the guide
    RateDiffers --> [*]: prompt to recheck month, protected status, units
    RateOK --> [*]
```

### 6. Design mapping: need, decision, code

Each row links a user need to a design decision and to the place in the code where it is kept.

| Need | Design decision | Where |
| --- | --- | --- |
| "Never show me a wrong split." | Reconcile or refuse; model IESCO's round-up; hints for the likely cause. | `engine.ts`, `engine/split.py` |
| "Tell me what is a guess." | Estimated and printed pills; an as-of line; a document and page on each source. | `sourcesCard()` in `main.ts`, `source_page` column |
| "Do not upload my bill." | On-device reader, no server, no analytics, identifiers never read or saved. | `ocr.ts`, `billparse.ts` |
| "I do not trust a photo reader." | Several reading passes merged, with the bill's own sums as a check; doubtful values are highlighted for review. | `mergeParsed`, `fillFrom` |
| "Money must add up exactly." | Whole paise in the app, `Decimal` in Python; the last part takes the remainder. | `apportion`, `rupeeHundred` |
| "Show me something I can picture." | Ring chart, a 100-square grid that always totals 100, a units-by-month bar chart. | `donut()`, `rupeeHundred`, `historyCard()` |
| "I read Urdu." | English and Urdu with right-to-left layout; a test keeps both languages in step. | `i18n.ts`, `i18n.test.ts` |
| "It must work on a weak connection." | Static app, network-first cache so new rates show at once and the app still opens offline. | `public/sw.js` |
| "Rates change." | Data in reviewed CSV files, rebuilt into one JSON file; a person updates it. | `data/reference/`, `build_data.py` |
| "Is the rule even right?" | Unconfirmed rules are listed in the open and tracked. | [Unconfirmed rules](#unconfirmed-rules-inferred-not-verified), `IMPROVEMENTS.md` |

### 7. The watchdog: closing the loop

Maps 3 and 4 showed two things that can go wrong without anyone noticing: the world changes (IESCO or NEPRA publish something) and the app breaks (a file goes missing, a script throws). The watchdog is the sensor and the alarm that closes those loops. It is described in [`watchdog/README.md`](watchdog/README.md).

```mermaid
flowchart LR
    subgraph WORLD["The world"]
        IESCO["IESCO tariff guide<br/>and news"]
        NEPRA["NEPRA news and<br/>notifications"]
        CLOCK["The calendar<br/>rates run to 31 Dec 2026"]
    end
    subgraph APP["Our app"]
        CSV["data/reference CSV"]
        DJ["data.json"]
        SITE["Live site<br/>and fresh build"]
    end
    subgraph WD["Watchdog (GitHub Actions, 4 times a day)"]
        SRC["Source watch<br/>page changed? new item?"]
        HEALTH["Data health<br/>valid, in step, not expired"]
        SMOKE["Smoke test<br/>real browser, synthetic user"]
    end
    ISSUE["GitHub issue<br/>plus optional chat message"]
    PERSON["A person reviews,<br/>updates data, ships"]
    IESCO --> SRC
    NEPRA --> SRC
    CLOCK --> HEALTH
    CSV --> HEALTH
    DJ --> HEALTH
    SITE --> SMOKE
    SRC --> ISSUE
    HEALTH --> ISSUE
    SMOKE --> ISSUE
    ISSUE --> PERSON
    PERSON -->|"new rates, fixed build"| CSV
    PERSON -->|"redeploy"| SITE
    ISSUE -.->|"closes itself when a health check passes again"| PERSON
    style WD fill:#e8f1fa,stroke:#1060b0,color:#14202e
    style ISSUE fill:#fff3d6,stroke:#b7791f,color:#14202e
```

It is deliberately an *outside* observer. The app sends nothing home, so breakage is detected by a synthetic user, not reported by real ones.

**Leverage points.** In systems terms, the changes that matter most here are not the code but the rules of the system: *information* (showing sources and the estimated/printed split), *self-correction* (reconcile or refuse, the rate check) and *goals* (the app is built to explain, not to accuse).

## Watchdog

A scheduled check on the world and on the app. Full detail, the alert table and the runbook are in [`watchdog/README.md`](watchdog/README.md).

- **Watches** IESCO's tariff guide and NEPRA's news pages for changes, and our own data for expiry and drift.
- **Drives** a fresh build and (if `SITE_URL` is set) the live site in a real browser: sample bill, Urdu, the How it works page, service worker and offline cache.
- **Alerts** with a GitHub issue per problem, an optional chat message, and closes health alerts by itself.
- **Open now:** the NEPRA component rates in the data run to 31 Dec 2026. After that the app carries them forward and says so, and the watchdog keeps reminding until IESCO's next determination is added.

```
python -m watchdog.run --checks health          # try it now
```

## Deploy (GitHub Pages)

The app is a static site, so GitHub Pages hosts it for free. `watchdog/workflows/deploy.yml` tests, builds and publishes it on every push to `main`, then opens the live site in a browser to check it.

1. Copy the three files in `watchdog/workflows/` to `.github/workflows/` and push to GitHub.
2. In the repository open **Settings, Pages**, and under **Build and deployment** set **Source** to **GitHub Actions**.
3. Push to `main` (or run **Actions, Deploy to GitHub Pages, Run workflow**). The site appears at <https://usmansafdar09.github.io/Electricity-Bill/>.
4. Add a repository variable `SITE_URL` with that address so the scheduled watchdog keeps testing the live site.

Free Pages needs a public repository (private repositories need a paid plan). The raw bills folder is git-ignored, and everything else in the repository is published source and public documents.

## Layout

| Path | Purpose |
| --- | --- |
| `engine/split.py` | The split logic. Pure functions, no dependencies. |
| `engine/components.py` | Loads the NEPRA component shares for a bill date. |
| `engine/expected_charge.py` | Looks up the 2026 IESCO slab rate and compares it with the billed cost of electricity. |
| `tests/` | 51 Python unit tests (19 engine, 32 watchdog). `tests/fixtures/` holds a format-sample bill with identifiers removed. |
| `data/reference/` | The populated tables: `tariff_component_iesco_cy2026.csv` (NEPRA CY2026 shares), `iesco_retail_tariff_2026-02.csv` (Feb 2026 tariff guide, residential and commercial, including the time-of-use row), `tou_peak_hours.csv` (seasonal peak windows) and `source_document.csv`. |
| `data/schema/` | CSV headers for each table. |
| `data/raw/` | Original downloaded documents, never edited: `iesco/`, `nepra/`, `bills/` (git-ignored). |
| `app/` | The PWA: Vite + TypeScript (strict), no backend. Run: `cd app && npm install && npm run dev` (use a normal local drive). Tests: `npm test` (107). `npm run data` rebuilds `public/data.json` from `data/reference/`. |
| `app/src/engine.ts` | TypeScript port of the engine, plus the slab check, the time-of-use check and the peak-window lookup. Money is held as whole paise. |
| `app/src/billparse.ts` | Turns recognised text into bill fields: both layouts, meter rows, late tiers, bill history, and the merge of several readings. |
| `app/src/ocr.ts` | Prepares the photo and runs the on-device readers: PaddleOCR first, then Tesseract passes if needed. `app/src/paddle.ts` is the PaddleOCR runner (text boxes, then recognition). `scripts/copy_ocr_assets.mjs` copies both readers, the models and the WebAssembly runtime (about 45 MB, git-ignored) into `public/ocr/` before dev and build. |
| `app/src/main.ts` | The calculator page: form, validation, results, summary card, share button. |
| `app/src/i18n.ts` | English and Urdu text for the calculator. A test checks both have the same keys and placeholders. |
| `app/src/architecture.ts`, `arch-content.ts`, `arch.css` | The "How it works" page and its English and Urdu text. |
| `app/src/share.ts`, `inputs.ts`, `theme.ts` | Share picture, amount and date input handling, the theme switch. |
| `app/public/sw.js` | Offline cache, network-first so updated rates show at once. Bump its version when the app shell changes. |
| `watchdog/` | The watchdog: `sources.json` (what to watch), `sources.py`, `health.py`, `smoke.py`, `notify.py`, `run.py`, `state/` (what has been seen), `README.md` (alerts and runbook). |
| `watchdog/workflows/` | `ci.yml` (tests, build and smoke on every push), `watchdog.yml` (scheduled watch, live check, alerts) and `deploy.yml` (publish to GitHub Pages, then test the live site). **Copy all three to `.github/workflows/`** so GitHub runs them. |
| `docs/landing.svg` | The animated banner at the top of this page (the same scene as the app's landing page). |
| `GUIDE.md` | What we built and how it works, end to end. |
| `DATA_REQUESTS.md` | What the data work needs from you. |
| `IMPROVEMENTS.md` | What is done and what is still needed, in priority order. |

## Why it is built this way

- **Static data, no server.** The data changes monthly or quarterly, so versioned CSV files reviewed by a person beat live scraping. A wrong rate costs more trust than a stale one.
- **Source on every number.** Each rate links to a `source_document` row and a page, and the app shows both next to the result.
- **Reconcile or refuse.** If the buckets do not add up to the amount payable within Rs 1, the engine raises an error. The app explains it in plain words and offers **Show the split anyway** (a gap of at most Rs 10 and 0.5 % is shown at once with a note). The difference is counted in the visible "Other lines" group and a note stays above the result, so nothing is hidden.
- **Unmapped lines stay visible.** Lines we cannot classify go to an `unmapped` bucket, never guessed or merged out of sight.
- **Bills stay on the phone.** The engine and the photo reader run on the device. Only the language and theme choice are saved, on that device.
- **Units are cumulative.** A bill is priced on the total units (normal plus peak). The app leads with the total and keeps the peak and normal split optional.
- **Photo reading is checked, not trusted.** Several readings are merged and amounts that cannot all be true together are discarded. Figures the bill does not back up are shown for the user to check before anything is explained.
- **Accessible colours.** Chart colours are at least 3:1 against their background in light and dark. Colour is never the only signal.

## Unconfirmed rules (inferred, not verified)

These came from one or two sample bills. Treat results that depend on them with care and check them on more real bills.

- A household that goes over 200 units pays its total-units slab rate on all units.
- The bill rounds the current-bill subtotal and the fuel-adjustment group up to the next rupee.
- NEPRA's average capacity, energy, transmission and distribution shares are applied to each slab as a modelling assumption.
- For bills newer than our latest NEPRA determination, its shares are assumed to still be a fair estimate. The result says when this happens.
- The seasonal peak hours (Dec to Feb 5 to 9 pm, Mar to May 6 to 10 pm, Jun to Aug 7 to 11 pm, Sep to Nov 6 to 10 pm) come from a NEPRA decision about PESCO and need confirming on an IESCO notice.
- Time-of-use rates are from the Feb 2026 guide. Rates for July to December 2026 were not found.
- The Urdu text needs a native-speaker review.

## Run the tests

```
python -m unittest discover -s tests     # engine and watchdog, from the project folder
cd app && npm test                       # app: engine port, parser, inputs, i18n, page text
```

## Third-party components

| Component | Used for | Licence |
|---|---|---|
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) PP-OCRv4 mobile models (ONNX, via `@gutenye/ocr-models`) | Main on-device photo reader | Apache-2.0 (models), MIT (package) |
| [onnxruntime-web](https://github.com/microsoft/onnxruntime) | Runs the PaddleOCR models in the browser (WebAssembly) | MIT |
| [tesseract.js](https://github.com/naptha/tesseract.js) and its English data | Fallback photo reader | Apache-2.0 |
