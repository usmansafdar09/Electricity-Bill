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
  for (const m of text.matchAll(re)) {
    const mi = monthIndex(m[1]);
    if (mi < 0) continue;
    const month = `${2000 + Number(m[2])}-${pad(mi + 1)}`;
    if (seen.has(month)) continue;
    seen.add(month);
    rows.push({ month, units: Number(m[3]), bill: Number(m[4]), paid: Number(m[5]) });
  }
  return rows.sort((a, b) => a.month.localeCompare(b.month)).slice(-12);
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
 * A meter row whose UNITS cell was lost by OCR: "<meter no> <MF> <previous> <present>" on one line,
 * or the readings wrapped onto the next line as two plain numbers (the UNITS cell, when read,
 * must then agree). Returns units = (present - previous) x MF. The meter number itself is never kept.
 */
function unitsFromReadings(line: string, next?: string): { units: number; key: string } | undefined {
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
    const fixed = line.replace(/(?<=\d)[lI](?!\w)/g, "1").replace(/(?<![A-Za-z])[lI](?=\d)/g, "1").replace(/(?<=\d)O|O(?=\d)/g, "0");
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
  return out.slice(0, 4);
}

/** "Till 07-DEC-26 7,205" and "After 07-DEC-26 7,472": the two late-payment amounts. */
function lateTiers(text: string): { first?: number; second?: number; until?: string } {
  const d = String.raw`(\d{1,2})-([A-Za-z]{3})-(\d{2})\s+(\d[\d,]*)`;
  const t = new RegExp(String.raw`till\s*` + d, "i").exec(text);
  const a = new RegExp(String.raw`after\s*` + d, "i").exec(text);
  const out: { first?: number; second?: number; until?: string } = {};
  if (t) {
    out.first = toNum(t[4]);
    if (monthIndex(t[2]) >= 0) out.until = `${2000 + Number(t[3])}-${pad(monthIndex(t[2]) + 1)}-${pad(Number(t[1]))}`;
  }
  if (a) out.second = toNum(a[4]);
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
 * The 2026 layout satisfies two sums: net + taxes = current bill, and
 * current bill + FFCA = grand total. OCR often misreads a digit or lets a printed
 * percentage stand in for an amount, so choose the candidates that satisfy both
 * sums. Returns undefined when no combination does, so the caller can fall back.
 */
function reconcileNewLayout(text: string) {
  const net = lineNumbers(text, String.raw`net\s*electricity\s*charges`).filter((n) => n > 0);
  const tax0 = lineNumbers(text, String.raw`(?<![A-Za-z])taxes\b`);
  // A currency mark can be read as an extra leading digit ("£1,971" as 51971), so also try without it.
  const tax = [...tax0, ...tax0.filter((n) => n >= 10000 && Number.isInteger(n)).map((n) => Number(String(n).slice(1)))];
  const cur = lineNumbers(text, String.raw`current\s*bill`).filter((n) => n > 0);
  const ffca = lineNumbers(text, String.raw`total\s*ffca`);
  const grand = [
    ...lineNumbers(text, String.raw`grand\s*total`),
    ...lineNumbers(text, String.raw`payable\s*within\s*due(?:\s*date)?`),
    ...lineNumbers(text, String.raw`due\s*date`),
  ].filter((n) => n >= 100);
  for (const c of cur)
    for (const n of net)
      for (const t of tax)
        if (Math.abs(n + t - c) < 1.5)
          for (const f of ffca.length ? ffca : [0])
            for (const g of grand)
              if (Math.abs(c + f - g) < 1.5) return { net: n, taxes: t, current: c, ffca: f, grand: g };
  return undefined;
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
    const regs = parseRegisters(text);
    // One register read is only doubtful when the table shows more than one meter row
    // (or none could be recognised); a single-meter bill is complete as read.
    const meterRows = text.split("\n").filter((l) => /^\W*(?:[A-Za-z]{1,3}[-\s]?)?\d{6,}\s*[|!]?\s*\d{1,4}(?:\s|[|!]|$)/.test(l)).length;
    if (regs.length === 1 && meterRows !== 1) bill.unitsPartial = true;
    if (regs.length) {
      bill.registers = regs;
      bill.units = regs.reduce((a, b) => a + b, 0);
      // Confirmed on an IESCO 2026 online bill: the first row is normal (off-peak) hours, the second is peak hours.
      if (regs.length === 2) { bill.offPeakUnits = regs[0]; bill.peakUnits = regs[1]; }
    }
    const tiers = lateTiers(text);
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
    if (p.history.length > out.history.length) out.history = p.history;
  }
  // Both hours found in any pass: the bill's units are the two added together, and nothing is missing.
  if (out.peakUnits !== undefined && out.offPeakUnits !== undefined) {
    out.units = out.peakUnits + out.offPeakUnits;
    out.registers = [out.offPeakUnits, out.peakUnits];
    delete out.unitsPartial;
  }
  return out;
}
