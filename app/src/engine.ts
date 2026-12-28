/**
 * Bill split engine (TypeScript port of ../engine/split.py + components.py).
 *
 * WHY a port: the app runs fully in the browser so no bill data leaves the
 * phone. The Python engine stays the reference; both are tested on the same
 * sample bill.
 *
 * Money is held as whole paise (integers) so rounding never creates phantom
 * rupees. Rates are small decimals and only used to compute shares.
 */

export type Bucket = "capacity" | "energy" | "delivery";
export const APPORTIONED: Bucket[] = ["capacity", "energy", "delivery"];

/**
 * Largest gap (paise) allowed between the payable amount we expect (lines plus
 * the bill's own round-up) and the amount printed. A safety margin only, now
 * that the round-up is modelled.
 */
export const TOLERANCE_PAISE = 100;

/** Round paise up to a whole rupee, as the bill does for its sub-totals. */
const ceilRupee = (paise: number): number => Math.ceil(paise / 100) * 100;

/** The lines do not add up to the amount payable. `diff` = payable - expected (paise). */
export class ReconcileError extends Error {
  constructor(message: string, readonly diff = 0, readonly total = 0, readonly payable = 0) {
    super(message);
  }
}

/**
 * A mismatch this small (at most Rs 10 and at most 0.5 % of the amount payable) is almost always a
 * misread digit or a stray line, so the split is shown with a note instead of being refused.
 * `diff` = payable - expected payable (paise), as carried by ReconcileError.
 */
export const SMALL_GAP_PAISE = 1000;
export function isSmallGap(diff: number, payable: number): boolean {
  const gap = Math.abs(diff);
  return gap <= SMALL_GAP_PAISE && gap <= payable * 0.005;
}

/** No NEPRA component rates for this DISCO and date. */
export class RatesError extends Error {}

export interface ComponentRow {
  disco: string;
  category: string;
  from: string; // ISO date, inclusive
  to: string; // ISO date, inclusive
  bucket: Bucket;
  rate: string;
  source: string;
  page: string;
}

export type Rates = Record<Bucket, number>;

/** Rupees (number or text) to whole paise. */
export const toPaise = (rupees: number | string): number => {
  const n = Number(rupees);
  if (!Number.isFinite(n)) throw new Error(`not a number: ${rupees}`);
  return Math.round(n * 100);
};

const sumPaise = (m: Record<string, number> = {}): number =>
  Object.values(m).reduce((a, b) => a + b, 0);

/**
 * NEPRA sets these rates for a calendar year, and a new decision can come after the year starts.
 * For a date after the newest rates we hold, this returns their last day: they are then carried
 * forward, and the result must say so. Undefined when `asOf` is not newer than our rates.
 */
export function carriedFrom(
  rows: ComponentRow[],
  disco: string,
  asOf: string, // YYYY-MM-DD
  category = "average_all_consumers",
): string | undefined {
  const last = rows.filter((r) => r.disco === disco && r.category === category).map((r) => r.to).sort().pop();
  return last !== undefined && asOf > last ? last : undefined;
}

/**
 * Per-unit rates per bucket for a DISCO on a date; refuses partial data.
 * A date after the newest rates uses those rates (see carriedFrom).
 */
export function componentRates(
  rows: ComponentRow[],
  disco: string,
  asOf: string, // YYYY-MM-DD
  category = "average_all_consumers",
): Rates {
  const rates: Rates = { capacity: 0, energy: 0, delivery: 0 };
  const seen = new Set<string>();
  const on = carriedFrom(rows, disco, asOf, category) ?? asOf;
  for (const r of rows) {
    if (r.disco !== disco || r.category !== category) continue;
    if (on < r.from || on > r.to) continue; // ISO dates compare as text
    rates[r.bucket] += Number(r.rate);
    seen.add(r.bucket);
  }
  const missing = APPORTIONED.filter((b) => !seen.has(b));
  if (missing.length) {
    throw new RatesError(`no ${disco} component rates for ${asOf} (missing ${missing.join(", ")})`);
  }
  return rates;
}

/** Split a billed charge by component shares; parts add back exactly. */
export function apportion(chargePaise: number, rates: Rates): Record<Bucket, number> {
  const total = APPORTIONED.reduce((a, k) => a + rates[k], 0);
  if (total <= 0) throw new Error("component rates must sum to a positive number");
  const parts = {} as Record<Bucket, number>;
  let running = 0;
  for (const k of APPORTIONED.slice(0, -1)) {
    parts[k] = Math.round((chargePaise * rates[k]) / total);
    running += parts[k];
  }
  parts[APPORTIONED[APPORTIONED.length - 1]] = chargePaise - running; // remainder
  return parts;
}

export interface SplitInput {
  energyCharge: number; // paise
  rates: Rates;
  adjustments?: Record<string, number>; // FPA, QTA... as printed (paise)
  taxes?: Record<string, number>; // as printed (paise)
  surcharge?: number; // as printed (paise)
  unmapped?: Record<string, number>; // lines we cannot classify (paise)
  /** FPA + GST on FPA + duty on FPA (paise), already inside adjustments/taxes. */
  fpaGroup?: number;
  amountPayable: number; // paise
}

export interface SplitResult {
  buckets: Record<Bucket | "adjustments" | "taxes" | "surcharge" | "unmapped", number>;
  total: number; // sum of the lines, before the bill's round-up
  rounding: number; // paise the bill rounded up (expected payable - total)
  gap: number; // paise, absolute, against the printed amount payable
}

/**
 * How far the amount payable is from what the entered lines add up to, in paise (payable minus the
 * expected payable): the same sum `splitBill` checks, without needing rates. 0 means an exact match.
 */
export function linesGap(i: Omit<SplitInput, "rates">): number {
  const total = i.energyCharge + sumPaise(i.adjustments) + sumPaise(i.taxes) + (i.surcharge ?? 0) + sumPaise(i.unmapped);
  const fpa = i.fpaGroup ?? 0;
  return i.amountPayable - (ceilRupee(total - fpa) + ceilRupee(fpa));
}

/**
 * Bucket split, checked against the amount payable (reconcile-or-refuse).
 *
 * ROUNDING: IESCO rounds two sub-totals UP to the next rupee: the current
 * bill, and the FPA group. The payable amount is the sum of those two.
 * Inferred from one bill (15,334.42 -> 15,335 and 316.67 -> 317), so the
 * Rs1 tolerance stays as a safety margin.
 */
export function splitBill(i: SplitInput): SplitResult {
  const buckets = {
    ...apportion(i.energyCharge, i.rates),
    adjustments: sumPaise(i.adjustments),
    taxes: sumPaise(i.taxes),
    surcharge: i.surcharge ?? 0,
    unmapped: sumPaise(i.unmapped),
  };
  const total = Object.values(buckets).reduce((a, b) => a + b, 0);
  const fpa = i.fpaGroup ?? 0;
  const expectedPayable = ceilRupee(total - fpa) + ceilRupee(fpa);
  const gap = Math.abs(expectedPayable - i.amountPayable);
  if (gap > TOLERANCE_PAISE) {
    throw new ReconcileError(
      `Lines add up to Rs ${(total / 100).toFixed(2)} but the bill says Rs ${(i.amountPayable / 100).toFixed(2)}.`,
      i.amountPayable - expectedPayable, total, i.amountPayable,
    );
  }
  return { buckets, total, rounding: expectedPayable - total, gap };
}

// ---------------------------------------------------------------------------
// Slab-rate check (port of engine/expected_charge.py)
//
// The bill's "cost of electricity" is ONE rate times ALL units. The tariff
// guide lists the rate per slab, so we show what the guide implies and compare.
// A mismatch is a prompt to recheck inputs, not an accusation of a billing
// error. Unprotected consumers pay the rate of the slab their TOTAL units fall
// in, on all units: inferred from one sample bill, to be confirmed on a 2026 bill.
// Not covered: fixed charges, protected eligibility, time-of-use, prepaid.
// ---------------------------------------------------------------------------

export interface TariffRow {
  category: string;
  slab: string;
  consumerType: string; // "Protected" | "Un-protected" | "All"
  rate: string; // Rs per kWh, kept as text (off-peak for time-of-use rows)
  peak?: string; // Rs per kWh at peak, time-of-use rows only
  fixedPerKw?: string; // Rs per kW per month, where the guide lists one
  from: string; // first date the guide applies, ISO
  source: string; // source_document id
  page?: string; // page of that document the rate is printed on
}

export type ConsumerKind = "unprotected" | "protected" | "lifeline";

/** (low, high) units for a slab label, or null for rows with no unit slab. */
export function slabBounds(slab: string): [number, number] | null {
  const s = slab.toLowerCase();
  let m = /^up to (\d+) units/.exec(s);
  if (m) return [0, Number(m[1])];
  m = /^above (\d+) units/.exec(s);
  if (m) return [Number(m[1]) + 1, Infinity];
  m = /^0*(\d+)-(\d+) units/.exec(s);
  if (m) return [Number(m[1]), Number(m[2])];
  return null;
}

/** Pick the tariff row whose slab holds `units`; narrowest slab wins. */
export function findSlab(
  rows: TariffRow[], category: string, kind: ConsumerKind, units: number,
): TariffRow {
  const type = kind === "unprotected" ? "un-protected" : "protected";
  let best: { width: number; row: TariffRow } | null = null;
  for (const r of rows) {
    if (r.category !== category || r.consumerType.toLowerCase() !== type) continue;
    if (r.slab.toLowerCase().includes("life line") !== (kind === "lifeline")) continue;
    const b = slabBounds(r.slab);
    if (!b || units < b[0] || units > b[1]) continue;
    const width = b[1] - b[0];
    if (!best || width < best.width) best = { width, row: r };
  }
  if (!best) throw new Error(`no slab for ${units} units in ${category}`);
  return best.row;
}

export interface SlabCheck {
  slab: string;
  ratePerKwh: number;
  expected: number; // paise
  billed: number; // paise
  difference: number; // paise, billed - expected
  status: "matches" | "differs";
}

/** Compare the billed cost of electricity with the guide's slab rate. */
export function checkCostOfElectricity(
  rows: TariffRow[], units: number, billedPaise: number, kind: ConsumerKind,
  category = "A-1 Residential",
): SlabCheck {
  const row = findSlab(rows, category, kind, units);
  const expected = Math.round(units * Number(row.rate) * 100);
  const difference = billedPaise - expected;
  return {
    slab: row.slab,
    ratePerKwh: Number(row.rate),
    expected,
    billed: billedPaise,
    difference,
    // Bills round each line, so allow Rs1.
    status: Math.abs(difference) <= TOLERANCE_PAISE ? "matches" : "differs",
  };
}

// ---------------------------------------------------------------------------
// Time-of-use check (residential A-1(b), sanctioned load 5 kW and above)
//
// The bill's cost of electricity = off-peak units x off-peak rate
//   + peak units x peak rate + a fixed charge (Rs per kW per month).
// The kW the fixed charge was worked out on (sanctioned load or maximum demand)
// is not always printed, so this is a plausibility check: the left-over after
// the energy part should be close to a whole or half kW times the fixed rate.
// ---------------------------------------------------------------------------

export interface TouCheck {
  offRate: number;
  peakRate: number;
  energy: number; // paise, units x guide rates
  billed: number; // paise
  remainder: number; // paise, billed - energy
  fixedPerKw: number; // Rs
  impliedKw: number; // remainder / fixed charge
  status: "consistent" | "check";
}

export function checkTouCharge(
  rows: TariffRow[], offUnits: number, peakUnits: number, billedPaise: number,
  category = "A-1 Residential",
): TouCheck {
  const row = rows.find((r) => r.category === category && /time of use/i.test(r.slab) && r.peak);
  if (!row) throw new Error("no time-of-use row");
  const offRate = Number(row.rate), peakRate = Number(row.peak), fixedPerKw = Number(row.fixedPerKw || 0);
  const energy = Math.round(offUnits * offRate * 100) + Math.round(peakUnits * peakRate * 100);
  const remainder = billedPaise - energy;
  const impliedKw = fixedPerKw > 0 ? remainder / 100 / fixedPerKw : 0;
  // Plausible: not negative, between 0.5 and 30 kW, and within 0.05 kW of a half-kW step.
  const half = impliedKw * 2;
  const consistent = remainder >= 0 && impliedKw >= 0.5 && impliedKw <= 30 && Math.abs(half - Math.round(half)) <= 0.1;
  return { offRate, peakRate, energy, billed: billedPaise, remainder, fixedPerKw, impliedKw, status: consistent ? "consistent" : "check" };
}

export interface PeakWindow {
  season: string; months: string; start: string; end: string;
  source?: string; // source_document id
  caveat?: string; // what is still unconfirmed about this window
}

/** The peak window for a date (YYYY-MM-DD or YYYY-MM), from the seasonal table. */
export function peakWindowFor(windows: PeakWindow[], date: string): PeakWindow | undefined {
  const m = Number(date.slice(5, 7));
  if (!m) return undefined;
  const season = m === 12 || m <= 2 ? "winter" : m <= 5 ? "spring" : m <= 8 ? "summer" : "autumn";
  return windows.find((w) => w.season === season);
}

// ---------------------------------------------------------------------------
// Help for a mismatch: where to look first
// ---------------------------------------------------------------------------

export type Hint =
  | { code: "short"; amount: number } // lines are below the bill: a line may be missing
  | { code: "over"; amount: number } // lines are above the bill: a line may be doubled
  | { code: "dup"; line: string; amount: number } // one entered line equals the difference
  | { code: "afterDue" }; // payable looks like the after-due-date amount

/**
 * Turn the size and sign of a mismatch into ordered hints.
 * diff = payable - expected payable (paise); lines = entered amounts by name.
 */
export function mismatchHints(diff: number, payable: number, lines: Record<string, number>): Hint[] {
  const abs = Math.abs(diff);
  const hints: Hint[] = [];
  if (diff > 0) {
    hints.push({ code: "short", amount: abs });
    // The after-due-date amount adds a late-payment surcharge of roughly 3-15%.
    if (payable > 0 && abs / payable >= 0.03 && abs / payable <= 0.15) hints.push({ code: "afterDue" });
  } else if (diff < 0) {
    hints.push({ code: "over", amount: abs });
    for (const [line, v] of Object.entries(lines)) {
      if (v > 0 && Math.abs(v - abs) <= TOLERANCE_PAISE) hints.push({ code: "dup", line, amount: v });
    }
  }
  return hints;
}

// ---------------------------------------------------------------------------
// "Where does your Rs 100 go?"
// ---------------------------------------------------------------------------

/**
 * Split 100 squares across the shares using the largest-remainder method so
 * the squares always add up to exactly 100. Negative amounts (credits) count as zero.
 */
export function rupeeHundred(amounts: number[]): number[] {
  const pos = amounts.map((a) => Math.max(a, 0));
  const total = pos.reduce((a, b) => a + b, 0);
  if (total <= 0) return amounts.map(() => 0);
  const exact = pos.map((a) => (a / total) * 100);
  const counts = exact.map(Math.floor);
  let left = 100 - counts.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r);
  for (const { i } of order) {
    if (left <= 0) break;
    if (pos[i] > 0) { counts[i]++; left--; }
  }
  return counts;
}
