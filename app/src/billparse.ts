/**
 * Read the useful numbers out of the TEXT of an IESCO bill (OCR output).
 *
 * WHY separate from OCR: this is pure and testable. OCR is noisy, so every
 * field is optional and the user always confirms the values before they are
 * used. Names, addresses and ID numbers are never extracted: only the
 * amounts, dates and unit counts listed in ParsedBill.
 *
 * Two layouts are understood:
 *  - the 2023 layout (cost of electricity, FPA, GST lines, "units consumed"),
 *  - the 2026 online layout ("Net Electricity Charges", one "Taxes" line,
 *    "Total FFCA", "Grand Total", a meter table with one row per register).
 * On a time-of-use meter the table has two rows with no labels: the first is
 * normal (off-peak) hours and the second is peak hours (confirmed on one bill).
 */
export interface HistoryRow { month: string; units: number; bill: number; paid: number }

export interface ParsedBill {
  units?: number;
  cost?: number;
  fpa?: number;
  qta?: number;
  surcharge?: number;
  ed?: number;
  tv?: number;
  gst?: number;
  gstFpa?: number;
  edFpa?: number;
  arrears?: number;
  currentBill?: number;
  totalFpa?: number;
  payable?: number;
  payableAfter?: number;
  lateSurcharge?: number;
  billMonth?: string; // YYYY-MM
  issueDate?: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  peakUnits?: number;
  offPeakUnits?: number;
  taxes?: number; // 2026 layout: one total taxes line
  other?: number; // arrears + instalment + adjustments, 2026 layout
  registers?: number[]; // units on each meter register, 2026 layout
  unitsPartial?: boolean; // 2026 layout but only one register was read; a second may have been missed
  payableAfterLate?: number; // second late tier
  lateUntil?: string; // YYYY-MM-DD, last day of the first late tier
  history: HistoryRow[];
}

const NUM = String.raw`(-?\d[\d,]*(?:\.\d+)?)`;
const GAP = String.raw`[^\d\n-]{0,14}`; // a few separator characters between label and value
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const toNum = (s: string): number => Number(s.replace(/,/g, ""));

/** First number that follows a label; undefined when the label is not found. */
function after(text: string, label: string): number | undefined {
  // "Net Electricity Charges 84.74 % 5353": skip a printed percentage before the amount.
  const m = new RegExp(label + String.raw`(?:\s*-?\d+(?:\.\d+)?\s*%)?` + GAP + NUM, "i").exec(text);
  return m ? toNum(m[1]) : undefined;
}

const pad = (n: number) => String(n).padStart(2, "0");

function monthIndex(token: string): number {
  return MONTHS.indexOf(token.slice(0, 3).toLowerCase());
}

/** Dates printed as "13 APR 23" in the header row; two-digit years are 20xx. */
function parseDates(text: string): { issue?: string; due?: string; month?: string } {
  const line = text.split("\n").find((l) => (l.match(/\b\d{1,2}\s?[A-Za-z]{3}\s?\d{2}\b/g) ?? []).length >= 3);
  if (!line) return {};
  const dates = [...line.matchAll(/\b(\d{1,2})\s?([A-Za-z]{3})\s?(\d{2})\b/g)]
    .map((m) => ({ d: Number(m[1]), m: monthIndex(m[2]), y: 2000 + Number(m[3]) }))
    .filter((x) => x.m >= 0);
  const iso = (x: { d: number; m: number; y: number }) => `${x.y}-${pad(x.m + 1)}-${pad(x.d)}`;
  const out: { issue?: string; due?: string; month?: string } = {};
  if (dates.length >= 2) {
    out.due = iso(dates[dates.length - 1]);
    out.issue = iso(dates[dates.length - 2]);
  }
  // The bill month is printed as "MAR 23" with no day; fall back to the reading date's month.
  const bm = /(?<![\d]\s?)\b([A-Za-z]{3})\s(\d{2})\b/.exec(line.replace(/\b\d{1,2}\s?[A-Za-z]{3}\s?\d{2}\b/g, " "));
  if (bm && monthIndex(bm[1]) >= 0) out.month = `${2000 + Number(bm[2])}-${pad(monthIndex(bm[1]) + 1)}`;
  else if (dates.length >= 3) out.month = iso(dates[dates.length - 3]).slice(0, 7);
  return out;
}

/** The 12-month table: "Mar22 315 21910 21910" (month, units, bill, payment). */
function parseHistory(text: string): HistoryRow[] {
  const re = /\b([A-Za-z]{3})\s?(\d{2})\s+(?:[A-Za-z]{1,3}\s+)?(\d{1,4}(?:\.\d)?)\s+(\d{1,7})\s+(\d{1,7})\b/g;
  const rows: HistoryRow[] = [];
  const seen = new Set<string>();
  const unresolved: RegExpMatchArray[] = [];
  for (const m of text.matchAll(re)) {
    const mi = monthIndex(m[1]);
    if (mi < 0) { unresolved.push(m); continue; }
    const month = `${2000 + Number(m[2])}-${pad(mi + 1)}`;
    if (seen.has(month)) continue;
    seen.add(month);
    rows.push({ month, units: Number(m[3]), bill: Number(m[4]), paid: Number(m[5]) });
  }
  // A month name the reader got wrong ("Jui" for Jul): one letter off, and only a month not already read.
  for (const m of unresolved) {
    const tok = m[1].toLowerCase();
    const near = MONTHS.map((name, i) => ({ i, d: [0, 1, 2].filter((k) => name[k] !== tok[k]).length }))
      .filter((c) => c.d === 1 && !seen.has(`${2000 + Number(m[2])}-${pad(c.i + 1)}`));
    if (near.length !== 1) continue;
    const month = `${2000 + Number(m[2])}-${pad(near[0].i + 1)}`;
    seen.add(month);
    rows.push({ month, units: Number(m[3]), bill: Number(m[4]), paid: Number(m[5]) });
  }
  return rows.filter(plausibleRow).sort((a, b) => a.month.localeCompare(b.month)).slice(-12);
}

/** A history row whose units cannot go with its bill (a digit lost: 34 for 341) is dropped rather than shown. */
function plausibleRow(r: HistoryRow): boolean {
  if (r.units <= 0 || r.bill <= 0) return true; // nothing to compare (new connection, unbilled month)
  const perUnit = r.bill / r.units;
  return !(perUnit > 150 || (r.units >= 50 && perUnit < 4));
}

/** Months missing between the first and last row of the history (a sign that OCR dropped rows). */
export function historyGaps(history: { month: string }[]): number {
  if (history.length < 2) return 0;
  const idx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  const ms = history.map((h) => idx(h.month)).sort((a, b) => a - b);
  return ms[ms.length - 1] - ms[0] + 1 - new Set(ms).size;
}

/** Whether another part of the bill backs up a figure that was read: yes, no (it disagrees), or nothing to compare with. */
export type Agreement = "yes" | "no" | "unknown";

/**
 * The units read from the meter table against the bill's own 12-month table for the same month. The two are
 * printed separately, so when they match, a misread digit in either is very unlikely.
 */
export function unitsAgree(p: Pick<ParsedBill, "units" | "billMonth" | "history">): { result: Agreement; tableUnits?: number } {
  if (p.units === undefined || !p.billMonth) return { result: "unknown" };
  const row = p.history.find((h) => h.month === p.billMonth);
  if (!row || row.units <= 0) return { result: "unknown" };
  return { result: row.units === p.units ? "yes" : "no", tableUnits: row.units };
}

/** The amount payable against the printed late-payment amount: payable + late surcharge should equal the after-due amount. */
export function payableAgrees(p: Pick<ParsedBill, "payable" | "payableAfter" | "lateSurcharge">): Agreement {
  if (p.payable === undefined || p.payableAfter === undefined || p.lateSurcharge === undefined) return "unknown";
  return Math.abs(p.payable + p.lateSurcharge - p.payableAfter) <= 1 ? "yes" : "no";
}

/** GST on its own line, not "GST on FPA" and not the "GST No." registration number. */
function gstAmount(text: string): number | undefined {
  for (const m of text.matchAll(new RegExp(String.raw`(?<![A-Za-z])gst(?!\s*(?:on|no))` + GAP + NUM, "gi"))) {
    return toNum(m[1]);
  }
  return undefined;
}

/** Peak / off-peak units, only when those words appear next to a number. */
function parsePeak(text: string): { peak?: number; off?: number } {
  const out: { peak?: number; off?: number } = {};
  for (const m of text.matchAll(/(off[\s-]*peak|peak)[^\d\n]{0,25}?(\d[\d,]*(?:\.\d+)?)/gi)) {
    const isOff = /^off/i.test(m[1]);
    if (isOff && out.off === undefined) out.off = toNum(m[2]);
    if (!isOff && out.peak === undefined) out.peak = toNum(m[2]);
  }
  return out;
}

/** "19 NOV 26" next to a label, for the 2026 layout where each date has its own heading. */
function labelledDate(text: string, label: string): string | undefined {
  const m = new RegExp(label + String.raw`[^\d\n]{0,30}(\d{1,2})\s?([A-Za-z]{3})\s?(\d{2})\b`, "i").exec(text);
  if (!m || monthIndex(m[2]) < 0) return undefined;
  return `${2000 + Number(m[3])}-${pad(monthIndex(m[2]) + 1)}-${pad(Number(m[1]))}`;
}

/**
 * Inside a token that is otherwise digits, camera photos turn 5 into "s", 0 into "o", 8 into "B" and so on
 * ("s7s62" for 57562). Only tokens made of digits and these look-alikes are changed, so words are left alone.
 */
function fixDigitLookalikes(line: string): string {
  return line.replace(/[0-9A-Za-z]{4,}/g, (tok) => {
    if (/[^0-9sSoOBgzZ]/.test(tok)) return tok;
    const digits = (tok.match(/\d/g) ?? []).length;
    if (digits < 2 || digits < tok.length - 2) return tok;
    return tok.replace(/[sS]/g, "5").replace(/[oO]/g, "0").replace(/B/g, "8").replace(/g/g, "9").replace(/[zZ]/g, "2");
  });
}

/**
 * A meter row whose UNITS cell was lost by OCR: "<meter no> <MF> <previous> <present>" on one line,
 * or the readings wrapped onto the next line as two plain numbers (the UNITS cell, when read,
 * must then agree). Returns units = (present - previous) x MF. The meter number itself is never kept.
 */
function unitsFromReadings(line: string, next?: string): { units: number; key: string } | undefined {
  // Sparse reading often drops the small MF cell: "<meter no> <previous> <present>" with nothing between.
  const noMf = /(?:^|\s)(?:[A-Za-z]{1,3}[-\s]?)?\d{6,}(?!\d)([^\d]*\d{4,7}[^\d]+\d{4,7}[^\d]*)$/.exec(line);
  if (noMf) {
    const two = [...noMf[1].matchAll(/\d+/g)].map((m) => Number(m[0]));
    if (two.length === 2 && two[1] > two[0] && two[1] - two[0] <= 3000) {
      return { units: two[1] - two[0], key: `${two[0]}-${two[1]}` };
    }
  }
  const head = /(?:^|\s)(?:[A-Za-z]{1,3}[-\s]?)?\d{6,}\s*[|!]?\s*(\d{1,4})(?=\s|[|!]|$)(.*)$/.exec(line);
  if (!head) return undefined;
  const mf = Number(head[1]);
  if (mf < 1 || mf > 1000) return undefined;
  const re = /(?<![\d,.])\d{3,7}(?![\d,.])/g;
  const plain = (s: string) => [...s.matchAll(re)].map((m) => Number(m[0]));
  // True when the text holds nothing numeric besides those plain numbers (OCR noise letters are fine).
  const onlyReadings = (s: string) => !/\d/.test(s.replace(re, ""));
  const rest = plain(head[2]);
  // Same line: the two readings and nothing else numeric after the MF.
  if (rest.length === 2 && onlyReadings(head[2]) && rest[1] > rest[0]) {
    return { units: (rest[1] - rest[0]) * mf, key: `${rest[0]}-${rest[1]}` };
  }
  // The printed UNITS cell may be garbled ("04" for 264) while both readings, which are at least four
  // digits long, are clear. Surcharge columns are three digits, so they cannot match this.
  const long = [...head[2].matchAll(/(?<![\d,.])\d{4,7}(?![\d,.])/g)].map((m) => Number(m[0]));
  if (long.length === 2 && long[1] > long[0] && (long[1] - long[0]) * mf <= 3000) {
    return { units: (long[1] - long[0]) * mf, key: `${long[0]}-${long[1]}` };
  }
  // Wrapped: the next line is just the two readings, and the printed units (if any) must match.
  const nx = next ? plain(next) : [];
  if (nx.length === 2 && onlyReadings(next!) && nx[1] > nx[0]) {
    const u = (nx[1] - nx[0]) * mf;
    if (rest.includes(u)) return { units: u, key: `${nx[0]}-${nx[1]}` };
  }
  return undefined;
}

/** Meter table rows: [MF] previous present units, where units = (present - previous) x MF. */
function parseRegisters(text: string): number[] {
  const out: number[] = [];
  const seenRows = new Set<string>();
  const rows = text.split("\n");
  for (let r = 0; r < rows.length; r++) {
    const line = rows[r];
    // History rows ("Jul26 ...") and date rows also contain number runs; skip them.
    if (/\b[A-Za-z]{3}\s?\d{2}\b/.test(line)) continue;
    // Typical OCR slips inside a number: "2l" for 21, "O" for 0.
    const fixed = fixDigitLookalikes(line.replace(/(?<=\d)[lI](?!\w)/g, "1").replace(/(?<![A-Za-z])[lI](?=\d)/g, "1").replace(/(?<=\d)O|O(?=\d)/g, "0"));
    const n = [...fixed.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    // Phone photos often lose the UNITS cell but keep the readings, so units come from the readings.
    const bare = unitsFromReadings(fixed, rows[r + 1]);
    if (bare !== undefined) { if (!seenRows.has(`b${bare.key}`)) { seenRows.add(`b${bare.key}`); out.push(bare.units); } continue; }
    for (let i = 0; i + 2 < n.length; i++) {
      const [a, b, u] = [n[i], n[i + 1], n[i + 2]];
      if (b > a && u > 0 && u === b - a) { if (!seenRows.has(`${a}-${b}`)) { seenRows.add(`${a}-${b}`); out.push(u); } break; } // multiplying factor 1
      if (i + 3 < n.length) {
        const mf = a, [p, q, w] = [n[i + 1], n[i + 2], n[i + 3]];
        if (mf > 1 && mf <= 1000 && q > p && w === (q - p) * mf) { if (!seenRows.has(`${p}-${q}`)) { seenRows.add(`${p}-${q}`); out.push(w); } break; }
      }
    }
  }
  // Stacked rows (a time-of-use meter prints two rows inside one table, so OCR may merge or reorder their cells):
  // the row-by-row reading above can then miss one row. Scan the whole meter section instead; it is trusted only
  // where the numbers prove themselves, and it replaces the row reading only when it finds more registers.
  const scanned = registersFromMeterSection(rows);
  return (scanned.length > out.length ? scanned : out).slice(0, 4);
}

/**
 * Registers found in the meter section ("METER NO" ... up to the charges table) by checking numbers against each
 * other: two readings count only when (present - previous) x MF is also printed in the section as the UNITS cell.
 * Dates, amounts with thousands commas and the repeated meter number cannot satisfy that, so they are never mistaken
 * for readings. Rows come out top to bottom (by where the previous reading sits).
 */
function registersFromMeterSection(rows: string[]): number[] {
  const start = rows.findIndex((l) => /meter\s*(?:no|info)/i.test(l));
  if (start < 0) return [];
  let end = Math.min(rows.length, start + 10);
  for (let i = start + 1; i < end; i++) if (/charges\s*breakdown|bill\s*charges|total\s*electricity/i.test(rows[i])) { end = i; break; }
  const nums: number[] = [];
  for (const line of rows.slice(start, end)) {
    const clean = fixDigitLookalikes(line)
      .replace(/\d{1,2}\s*-\s*[A-Za-z]{3}\s*-\s*\d{2,4}/g, " ") // dates
      .replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?/g, " ") // amounts such as 18,116
      .replace(/\d+\.\d+/g, " "); // percentages and decimals
    for (const m of clean.matchAll(/(?<![\d.])\d+(?![\d.])/g)) nums.push(Number(m[0]));
  }
  // Every way the numbers can fit "previous, present, units", then the most natural ones first: readings that sit
  // side by side beat readings with a number between them. A printed number is one thing only (a reading or a
  // units cell), so "259 ... 1029" cannot claim 770 as its units when 770 -> 1029 already accounts for 259.
  const cands: { i: number; j: number; k: number; units: number }[] = [];
  for (let i = 0; i < nums.length; i++) {
    const a = nums[i];
    if (a < 100 || a >= 1e7) continue; // a reading, not a small cell (MF, units) and not a 7+ digit meter number
    for (let j = i + 1; j <= i + 3 && j < nums.length; j++) {
      const b = nums[j];
      if (b <= a || b >= 1e7 || b - a > 3000) continue;
      const find = (u: number) => nums.findIndex((x, k) => k !== i && k !== j && x === u);
      let k = find(b - a), units = b - a;
      if (k < 0) {
        for (const mf of nums) {
          if (mf > 1 && mf <= 1000 && (k = find((b - a) * mf)) >= 0) { units = (b - a) * mf; break; }
        }
      }
      if (k >= 0) cands.push({ i, j, k, units });
    }
  }
  cands.sort((x, y) => (x.j - x.i) - (y.j - y.i) || x.i - y.i);
  const used = new Set<number>();
  const found: { at: number; units: number }[] = [];
  for (const c of cands) {
    if (used.has(c.i) || used.has(c.j) || used.has(c.k)) continue;
    used.add(c.i); used.add(c.j); used.add(c.k);
    found.push({ at: c.i, units: c.units });
  }
  return found.sort((x, y) => x.at - y.at).map((f) => f.units);
}

/** "Till 07-DEC-26 7,205" and "After 07-DEC-26 7,472": the two late-payment amounts. */
function lateTiers(text: string): { first?: number; second?: number; until?: string } {
  const d = String.raw`(\d{1,2})-([A-Za-z]{3})-(\d{2})[ \t]+(\d[\d,]*)`; // same line only; amounts on the next row are handled below
  const t = new RegExp(String.raw`till\s*` + d, "i").exec(text);
  const a = new RegExp(String.raw`after\s*` + d, "i").exec(text);
  const out: { first?: number; second?: number; until?: string } = {};
  if (t) {
    out.first = toNum(t[4]);
    if (monthIndex(t[2]) >= 0) out.until = `${2000 + Number(t[3])}-${pad(monthIndex(t[2]) + 1)}-${pad(Number(t[1]))}`;
  }
  if (a) out.second = toNum(a[4]);
  if (out.first === undefined || out.second === undefined) {
    // On some layouts the two dates sit on one row and their amounts on the row below.
    const lines = text.split("\n");
    const at = lines.findIndex((l) => /(?:ti[l1]{1,2}|thi)\s*\d{1,2}-[A-Za-z0-9]{3}-\d{2}/i.test(l) && /after\s*\d{1,2}-/i.test(l));
    if (at >= 0) {
      for (const l of lines.slice(at + 1, at + 4)) {
        const nums = [...l.matchAll(/\d{1,3}(?:,\d{3})+|\d{4,6}/g)].map((m) => toNum(m[0]));
        if (nums.length >= 2 && nums[1] > nums[0]) { out.first ??= nums[0]; out.second ??= nums[1]; break; }
      }
      const du = /(\d{1,2})-([A-Za-z]{3})-(\d{2})/.exec(lines[at]);
      if (du && out.until === undefined && monthIndex(du[2]) >= 0) out.until = `${2000 + Number(du[3])}-${pad(monthIndex(du[2]) + 1)}-${pad(Number(du[1]))}`;
    }
  }
  return out;
}

/** Numbers that follow a label on its line(s), minus printed percentages like "84.74 %". */
function lineNumbers(text: string, label: string): number[] {
  const out: number[] = [];
  let seen = 0;
  for (const line of text.split("\n")) {
    const m = new RegExp(label, "i").exec(line);
    if (!m || seen++ >= 3) continue;
    const rest = line.slice(m.index + m[0].length);
    for (const n of rest.matchAll(/(\d[\d,]*(?:\.\d+)?)(\s?(?:%|96))?/g)) if (!n[2]) out.push(toNum(n[1]));
  }
  return out;
}

/**
 * Solve the 2026 layout's two sums: net + taxes = current bill, and current bill + FFCA = grand total.
 * Each amount is a list of OCR candidates (or undefined when none was read). Returns the set that
 * satisfies the sums, deriving at most one amount that the photo lost, or undefined.
 * At least four of the five amounts must be read, and one of the two sums must be checked
 * with all three of its numbers read, so a few garbled digits cannot produce an answer.
 */
function solveSums(n?: number, t?: number, c?: number, f?: number, g?: number) {
  const known = [n, t, c, f, g].filter((v) => v !== undefined).length;
  if (known < 4) return undefined;
  let verified = false;
  if (n !== undefined && t !== undefined && c !== undefined) { if (Math.abs(n + t - c) >= 1.5) return undefined; verified = true; }
  if (c !== undefined && f !== undefined && g !== undefined) { if (Math.abs(c + f - g) >= 1.5) return undefined; verified = true; }
  // Without the current-bill line, net + taxes + FFCA = grand total is still a check on four numbers.
  if (c === undefined && n !== undefined && t !== undefined && f !== undefined && g !== undefined) {
    if (Math.abs(n + t + f - g) >= 1.5) return undefined;
    verified = true;
  }
  if (!verified) return undefined;
  if (c === undefined) c = n !== undefined && t !== undefined ? n + t : g! - f!;
  if (t === undefined) t = c - n!;
  if (n === undefined) n = c - t;
  if (f === undefined) f = g! - c;
  if (g === undefined) g = c + f;
  if (n <= 0 || t < 0 || c <= 0 || f < 0 || g <= 0) return undefined;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { net: r(n), taxes: r(t), current: r(c), ffca: r(f), grand: r(g), known };
}

function reconcileNewLayout(text: string) {
  const net = lineNumbers(text, String.raw`net\s*electricity\s*charges`).filter((v) => v > 0);
  const tax0 = lineNumbers(text, String.raw`(?<![A-Za-z])taxes\b`).filter((v) => v > 0);
  // A currency mark can be read as an extra leading digit ("£1,971" as 51971), so also try without it.
  const tax = [...tax0, ...tax0.filter((v) => v >= 10000 && Number.isInteger(v)).map((v) => Number(String(v).slice(1)))];
  const cur = lineNumbers(text, String.raw`current\s*bill`).filter((v) => v > 0);
  const ffca = lineNumbers(text, String.raw`total\s*ffca`);
  const grand = [
    ...lineNumbers(text, String.raw`grand\s*total`),
    ...lineNumbers(text, String.raw`payable\s*within\s*due(?:\s*date)?`),
    ...lineNumbers(text, String.raw`due\s*date`),
  ].filter((v) => v >= 100);
  const opt = (a: number[]) => [...new Set(a), undefined] as (number | undefined)[];
  let best: ReturnType<typeof solveSums>;
  // Candidates may be missing, so every list also allows "not read"; a line with no FFCA at all means none charged.
  for (const n of opt(net)) for (const t of opt(tax)) for (const c of opt(cur))
    for (const f of opt(ffca.length ? ffca : [0])) for (const g of opt(grand)) {
      const sol = solveSums(n, t, c, f, g);
      if (sol && (!best || sol.known > best.known)) best = sol;
    }
  if (best) return best;
  // Last resort: the bill prints the net and tax shares ("83.64 %" and "16.36 %"). With the net amount
  // and the grand total read, taxes follow from the shares and FFCA from what is left.
  const p1 = percentOn(text, String.raw`net\s*electricity\s*charges`);
  const p2 = percentOn(text, String.raw`(?<![A-Za-z])taxes\b`);
  if (p1 && p2 && Math.abs(p1 + p2 - 100) < 0.2) {
    type Sums = NonNullable<ReturnType<typeof solveSums>>;
    let found: Sums | undefined;
    for (const n of net) for (const g of grand) {
      const t = Math.round((n * p2) / p1); // bills print whole rupees
      const f = g - n - t;
      if (f < -1.5 || f > g * 0.25) continue;
      const agrees = tax.some((x) => Math.abs(x - t) < 2) || ffca.some((x) => Math.abs(x - f) < 2);
      const cand = { net: n, taxes: t, current: n + t, ffca: Math.max(0, f), grand: g, known: 2 + (agrees ? 1 : 0) };
      if (!found || cand.known > found.known) found = cand;
    }
    return found;
  }
  return undefined;
}

/** The percentage printed on a labelled line ("Net Electricity Charges 83.64 %"). */
function percentOn(text: string, label: string): number | undefined {
  for (const line of text.split("\n")) {
    const m = new RegExp(label, "i").exec(line);
    if (!m) continue;
    const p = /(\d{1,2}\.\d{1,2})\s?(?:%|96)/.exec(line.slice(m.index + m[0].length));
    if (p) return Number(p[1]);
  }
  return undefined;
}

/** Units from the meter table rows, set on the bill (also the peak and normal split when there are two rows). */
function applyRegisters(bill: ParsedBill, text: string) {
  const regs = parseRegisters(text);
  // One register read is only doubtful when the table shows more than one meter row
  // (or none could be recognised); a single-meter bill is complete as read.
  const meterRows = text.split("\n").filter((l) => /^\W*(?:[A-Za-z]{1,3}[-\s]?)?\d{6,}(?!\d)\W*\d/.test(l)).length;
  if (regs.length === 1 && meterRows !== 1) bill.unitsPartial = true;
  if (regs.length) {
    bill.registers = regs;
    bill.units = regs.reduce((a, b) => a + b, 0);
    // Confirmed on an IESCO 2026 online bill: the first row is normal (off-peak) hours, the second is peak hours.
    if (regs.length === 2) { bill.offPeakUnits = regs[0]; bill.peakUnits = regs[1]; }
  }
}

export function parseBill(text: string): ParsedBill {
  const dates = parseDates(text);
  const peak = parsePeak(text);
  const bill: ParsedBill = {
    units: after(text, String.raw`units?\s*consumed`),
    cost: after(text, String.raw`cost\s*of\s*electricity`),
    fpa: after(text, String.raw`fuel\s*price\s*adjust\w*`),
    qta: after(text, String.raw`(?:qtr|quarterly)\s*tariff\s*adj\S*`),
    surcharge: after(text, String.raw`f\.?\s*c\.?\s*surcharge`),
    ed: after(text, String.raw`electricity\s*duty`),
    tv: after(text, String.raw`tv\s*fee`),
    gst: gstAmount(text),
    gstFpa: after(text, String.raw`gst\s*on\s*fpa`),
    edFpa: after(text, String.raw`\bed\s*on\s*fpa`),
    arrears: after(text, String.raw`arrear\s*/?\s*age`),
    currentBill: after(text, String.raw`current\s*bill`),
    totalFpa: after(text, String.raw`total\s*fpa`),
    payable: after(text, String.raw`payable\s*within\s*due(?:\s*date)?`),
    payableAfter: after(text, String.raw`payable\s*after\s*due(?:\s*date)?`),
    lateSurcharge: after(text, String.raw`l\.?\s*p\.?\s*surcharge`),
    billMonth: dates.month,
    issueDate: dates.issue,
    dueDate: dates.due,
    peakUnits: peak.peak,
    offPeakUnits: peak.off,
    history: parseHistory(text),
  };
  if (/net\s*electricity\s*charges/i.test(text)) {
    // 2026 layout. Taxes are one line; the fuel adjustment is "Total FFCA" and carries no tax.
    const rc = reconcileNewLayout(text);
    if (rc) {
      Object.assign(bill, { cost: rc.net, taxes: rc.taxes, currentBill: rc.current, fpa: rc.ffca, payable: rc.grand });
    } else {
      // No consistent set: keep the last number on each line (the amount sits after any percentage).
      const last = (label: string) => lineNumbers(text, label).filter((n) => n > 0).at(-1);
      bill.cost = last(String.raw`net\s*electricity\s*charges`);
      bill.taxes = last(String.raw`(?<![A-Za-z])taxes\b`);
      bill.fpa = last(String.raw`total\s*ffca`);
      bill.currentBill = last(String.raw`current\s*bill`);
      bill.payable = last(String.raw`grand\s*total`) ?? bill.payable;
    }
    const parts = [after(text, String.raw`arrears`), after(text, String.raw`instal+ment`), after(text, String.raw`(?<![A-Za-z])adjustments`)];
    const other = parts.reduce<number>((a, b) => a + (b ?? 0), 0);
    if (other !== 0) bill.other = other;
    applyRegisters(bill, text);
    const tiers = lateTiers(text);
    // The late amount must be a little above the amount due; anything else is a misread.
    if (tiers.first !== undefined && bill.payable !== undefined && !(tiers.first > bill.payable && tiers.first < bill.payable * 1.5)) {
      tiers.first = undefined; tiers.second = undefined;
    }
    // A label match such as "after due date 07-DEC" can leave a stray small number; it must be a plausible amount too.
    if (bill.payableAfter !== undefined && bill.payable !== undefined && !(bill.payableAfter > bill.payable && bill.payableAfter < bill.payable * 1.5)) delete bill.payableAfter;
    if (tiers.first !== undefined) {
      bill.payableAfter = tiers.first;
      bill.payableAfterLate = tiers.second;
      bill.lateUntil = tiers.until;
      if (bill.payable !== undefined) bill.lateSurcharge = tiers.first - bill.payable;
    }
    // One amount that OCR lost can be recovered from the sums: net = grand total - FFCA - taxes.
    if ((bill.cost === undefined || bill.cost <= 0) && bill.payable !== undefined && bill.taxes !== undefined) {
      const derived = bill.payable - (bill.fpa ?? 0) - bill.taxes;
      if (derived > 0) bill.cost = Math.round(derived * 100) / 100;
    }
    bill.issueDate = labelledDate(text, String.raw`issue\s*date`) ?? bill.issueDate;
    bill.dueDate = labelledDate(text, String.raw`(?<!within\s)due\s*date`) ?? bill.dueDate;
    if (!bill.issueDate || !bill.dueDate) {
      // The date boxes sit on a coloured background that OCR often misses, but the
      // due date is printed again in the bottom table and the barcode line.
      const all = [...new Set([...text.matchAll(/\b(\d{1,2})\s?([A-Za-z]{3})\s?(\d{2})\b/g)]
        .filter((m) => monthIndex(m[2]) >= 0)
        .map((m) => `${2000 + Number(m[3])}-${pad(monthIndex(m[2]) + 1)}-${pad(Number(m[1]))}`))].sort();
      if (all.length >= 2) {
        bill.dueDate = bill.dueDate ?? all[all.length - 1];
        bill.issueDate = bill.issueDate ?? all[all.length - 2];
      } else if (all.length === 1) bill.dueDate = bill.dueDate ?? all[0];
    }
    const bm = /bill\s*month[^\d]{0,40}?\b([A-Za-z]{3})\s?(\d{2})\b/i.exec(text);
    if (bm && monthIndex(bm[1]) >= 0) bill.billMonth = `${2000 + Number(bm[2])}-${pad(monthIndex(bm[1]) + 1)}`;
    // The 2023 lines that this layout does not have must not borrow numbers from elsewhere.
    for (const k of ["ed", "tv", "gst", "gstFpa", "edFpa", "qta", "surcharge", "totalFpa"] as const) delete bill[k];
  }
  // A pass that missed the 2026 amounts can still have read the meter table.
  if (bill.units === undefined) applyRegisters(bill, text);
  // The bill month's own box is often lost by OCR; the issue date falls in the same month.
  if (!bill.billMonth && bill.issueDate) bill.billMonth = bill.issueDate.slice(0, 7);
  for (const k of Object.keys(bill) as (keyof ParsedBill)[]) if (bill[k] === undefined) delete bill[k];
  return bill;
}

/** Plain-language facts for the summary card. */
export interface BillSummary {
  units?: number;
  avgUnits?: number; // mean of the other months on the bill's history table
  vsAvgPct?: number; // this month against that mean, in percent
  peakUnits?: number;
  offPeakUnits?: number;
  peakPct?: number;
  payable?: number;
  dueDate?: string;
  lateSurcharge?: number;
  payableAfter?: number;
  billMonth?: string;
  registers?: number[];
  unitsPartial?: boolean;
  payableAfterLate?: number;
  lateUntil?: string;
  history: HistoryRow[];
}

/**
 * The day whose NEPRA rates apply to a bill read from a photo.
 * A bill is issued the month AFTER the electricity was used (a December bill arrives in
 * January), and the rates follow the bill month. So when the bill month is exactly the month
 * before the issue date, use the bill month. Anything else (same month, unreadable or odd
 * month, such as a misread year) keeps the issue date, so a bad read can never push a bill
 * into a period that has no rates.
 */
export function ratesDate(issueDate: string, billMonth?: string): string {
  if (!billMonth || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || !/^\d{4}-\d{2}$/.test(billMonth)) return issueDate;
  const y = Number(issueDate.slice(0, 4)), m = Number(issueDate.slice(5, 7));
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return billMonth === prev ? `${billMonth}-15` : issueDate; // mid-month: safely inside a period
}

export function summarize(p: ParsedBill): BillSummary {
  const s: BillSummary = { history: p.history, units: p.units, payable: p.payable, dueDate: p.dueDate,
    lateSurcharge: p.lateSurcharge, payableAfter: p.payableAfter, billMonth: p.billMonth,
    registers: p.registers && p.registers.length >= 2 ? p.registers : undefined,
    payableAfterLate: p.payableAfterLate, lateUntil: p.lateUntil, unitsPartial: p.unitsPartial };
  if (p.units !== undefined) {
    // Months with 0 units (a new connection, say) would pull the average down unfairly.
    const others = p.history.filter((h) => h.month !== p.billMonth && h.units > 0).map((h) => h.units);
    if (others.length >= 3) {
      s.avgUnits = Math.round(others.reduce((a, b) => a + b, 0) / others.length);
      s.vsAvgPct = Math.round(((p.units - s.avgUnits) / s.avgUnits) * 100);
    }
  }
  if (p.peakUnits !== undefined || p.offPeakUnits !== undefined) {
    s.peakUnits = p.peakUnits;
    s.offPeakUnits = p.offPeakUnits;
    const tot = (p.peakUnits ?? 0) + (p.offPeakUnits ?? 0);
    if (p.peakUnits !== undefined && tot > 0) s.peakPct = Math.round((p.peakUnits / tot) * 100);
  }
  return s;
}

/**
 * The bars of the units chart: the bill's history plus this bill's month. This month's bar always
 * carries the bill's own total units (both meter registers added), whatever the history table lists.
 */
export function chartMonths(s: Pick<BillSummary, "history" | "billMonth" | "units">): { month: string; units: number; missing?: boolean }[] {
  const months: { month: string; units: number; missing?: boolean }[] = s.history.map((h) => ({ month: h.month, units: h.units }));
  if (s.billMonth && s.units !== undefined && s.units > 0) {
    const own = months.find((h) => h.month === s.billMonth);
    if (own) own.units = s.units;
    else months.push({ month: s.billMonth, units: s.units });
  }
  months.sort((x, y) => x.month.localeCompare(y.month));
  // A month between two read months that is not there was not read: keep its place, marked, so the
  // chart does not quietly close the gap.
  const idx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const out: { month: string; units: number; missing?: boolean }[] = [];
  for (const h of months) {
    const prev = out[out.length - 1];
    if (prev) for (let k = idx(prev.month) + 1; k < idx(h.month) && k - idx(prev.month) <= 12; k++) {
      out.push({ month: `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`, units: 0, missing: true });
    }
    out.push(h);
  }
  return out;
}

/** History rows from two passes: each month from whichever pass read it, newest 12 months. */
function unionHistory(a: HistoryRow[], b: HistoryRow[]): HistoryRow[] {
  const byMonth = new Map(a.map((h) => [h.month, h]));
  for (const h of b) if (!byMonth.has(h.month)) byMonth.set(h.month, h);
  return [...byMonth.values()].sort((x, y) => x.month.localeCompare(y.month)).slice(-12);
}

const CORE: (keyof ParsedBill)[] = ["cost", "payable", "units", "fpa", "qta", "taxes", "ed", "gst", "gstFpa", "edFpa", "tv", "surcharge"];

/**
 * Combine the readings of several OCR passes over the same photo: start from the
 * pass that found the most amounts and fill gaps from the others.
 */
export function mergeParsed(list: ParsedBill[]): ParsedBill {
  if (list.length === 0) return { history: [] };
  const score = (p: ParsedBill) => CORE.filter((k) => p[k] !== undefined).length;
  const sorted = [...list].sort((a, b) => score(b) - score(a));
  const out: ParsedBill = { ...sorted[0], history: sorted[0].history };
  for (const p of sorted.slice(1)) {
    for (const k of Object.keys(p) as (keyof ParsedBill)[]) {
      if (k === "history") continue;
      if (out[k] === undefined) (out as unknown as Record<string, unknown>)[k] = p[k];
    }
    out.history = unionHistory(out.history, p.history);
  }
  // Late amounts: on the bills seen so far the second late surcharge is double the first, so the two
  // amounts must agree with the amount due ("7298" read for 7,205 does not). Take the pass whose pair
  // agrees with the final amount due; if none does, show no late amounts rather than a wrong one.
  if (out.payable !== undefined && (out.payableAfter !== undefined || list.some((p) => p.payableAfter !== undefined))) {
    const due = out.payable;
    const agrees = (f: number, g: number) => f > due && Math.abs(f - (due + (g - due) / 2)) <= 3;
    const pair = list.find((p) => p.payableAfter !== undefined && p.payableAfterLate !== undefined && agrees(p.payableAfter, p.payableAfterLate));
    if (pair) {
      out.payableAfter = pair.payableAfter; out.payableAfterLate = pair.payableAfterLate;
      out.lateSurcharge = pair.payableAfter! - due;
      out.lateUntil = pair.lateUntil ?? out.lateUntil;
    } else if (out.payableAfter !== undefined && out.payableAfterLate !== undefined) {
      delete out.payableAfter; delete out.payableAfterLate; delete out.lateSurcharge;
    }
  }
  // The doubt about a missing second register belongs to the pass that supplied the units; if another
  // pass read the same units without that doubt, it does not stand.
  if (out.unitsPartial && list.some((p) => p.units === out.units && p.registers && !p.unitsPartial)) delete out.unitsPartial;
  // Both hours found in any pass: the bill's units are the two added together, and nothing is missing.
  if (out.peakUnits !== undefined && out.offPeakUnits !== undefined) {
    out.units = out.peakUnits + out.offPeakUnits;
    out.registers = [out.offPeakUnits, out.peakUnits];
    delete out.unitsPartial;
  }
  return out;
}

/**
 * Read all OCR passes of one photo. Each pass is parsed alone and the results merged. The passes joined
 * into one text are parsed too, but only their amounts are used: the sums then have more candidates to
 * agree on, while meter rows from different passes must never be mixed into one another.
 */
export function parseBillPasses(texts: string[]): ParsedBill {
  const each = texts.map(parseBill);
  if (texts.length < 2) return mergeParsed(each);
  const joined = parseBill(texts.join("\n"));
  for (const k of ["units", "registers", "unitsPartial", "peakUnits", "offPeakUnits"] as const) delete joined[k];
  return mergeParsed([...each, joined]);
}
