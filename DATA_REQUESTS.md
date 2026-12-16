# Data engineering: what is needed from you

Scope for now: **IESCO only.** Other DISCOs wait until their sample bills and tariff documents exist.

## 1. Sample bills (highest priority)
- The one or two IESCO bills you already have, as PDF or photo.
- More IESCO bills if you can get them: at least 5 in total, with different unit counts, including one under 200 units (protected slab) and one well above it, and one commercial bill if possible. Two bills cannot show whether the split works across slabs.
- Remove name, address, reference number and meter number before sharing. Keep every charge line, units, dates and the amount payable.
- Put them in `data/raw/bills/` named `IESCO_YYYY-MM.ext`. That folder is excluded from git.

## 2. IESCO tariff documents
- Latest NEPRA tariff determination and rebasing decision for IESCO.
- Monthly FCA and quarterly QTA notifications for the last 12 months.
- The government notification that sets the current surcharge per unit.
- Put them in `data/raw/nepra/` and `data/raw/govt/`. If a site blocks downloads here, download them yourself and drop them in.

## 3. Decisions still open
- Who is the power-sector reviewer for the method?
- Should the optional photo entry stay in the MVP?

## 4. Access
- Any existing IESCO tariff tables from earlier power-sector work that can seed the dataset.
