import "./style.css";
import { initTheme } from "./theme";
import { getLang, initialLang, setLang, t, type Key, type Lang } from "./i18n";
import {
  RatesError, ReconcileError, TOLERANCE_PAISE, isSmallGap, linesGap, checkCostOfElectricity, checkTouCharge, peakWindowFor, componentRates, carriedFrom, mismatchHints, rupeeHundred,
  splitBill, toPaise,
  type ComponentRow, type ConsumerKind, type PeakWindow, type SlabCheck, type TouCheck, type SplitResult, type TariffRow,
} from "./engine";
import { formatAmountLive, parseAmount, validateAmount, type FieldError } from "./inputs";
import { chartMonths, historyGaps, parseBillPasses, payableAgrees, ratesDate, summarize, unitsAgree, type BillSummary, type ParsedBill } from "./billparse";
import { isPdf, PdfOpenError } from "./pdf";
import { makeShareImage, shareOrDownload, type ShareImageData } from "./share";

interface AppData {
  components: ComponentRow[];
  tariff: TariffRow[];
  peakHours: PeakWindow[];
  sources: Record<string, { publisher: string; title: string; url: string; retrieved?: string }>;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const SVG = "http://www.w3.org/2000/svg";
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const form = $<HTMLFormElement>("form");
const errorEl = $<HTMLElement>("error");
const resultEl = $<HTMLElement>("result");
const summaryEl = $<HTMLElement>("summary");
const outEl = $<HTMLElement>("out");
const figuresEl = $<HTMLDetailsElement>("figures");
const figuresLabel = $<HTMLElement>("figures-label");
const explainBtn = $<HTMLButtonElement>("explain");
const inputOf = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
/** Issue date and bill month read from the last photo; used only while the date box still holds that issue date. */
let photoDates: { issue: string; month: string } | undefined;

/** Western digits in both languages: that is how Pakistani bills print them. */
const rs = (paise: number) =>
  "Rs " + (paise / 100).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rsPlain = (rupees: number) =>
  "Rs " + rupees.toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
/** Isolate left-to-right text (slab names, signed amounts) so Urdu lines do not reorder it. */
const ltr = (s: string) => `\u2066${s}\u2069`;
const loc = () => (getLang() === "ur" ? "ur-PK-u-nu-latn" : "en-GB");
const fmtDate = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString(loc(), { day: "numeric", month: "long", year: "numeric" });
const fmtMonth = (ym: string, style: "long" | "short" = "long") =>
  new Date(ym + "-01T00:00:00").toLocaleDateString(loc(), style === "long" ? { month: "long", year: "numeric" } : { month: "short" });

// ---------------------------------------------------------------------------
// Buckets and colours
// ---------------------------------------------------------------------------
type BucketKey = keyof SplitResult["buckets"];
const BUCKETS: { key: BucketKey; kind: "est" | "printed" | "other" }[] = [
  { key: "capacity", kind: "est" },
  { key: "energy", kind: "est" },
  { key: "delivery", kind: "est" },
  { key: "adjustments", kind: "printed" },
  { key: "taxes", kind: "printed" },
  { key: "surcharge", kind: "printed" },
  { key: "unmapped", kind: "other" },
];
// Colours come from CSS variables so they switch with the theme.
const cssColor = (k: BucketKey) => `var(--c-${k})`;
// The shared picture is always light, so it uses fixed colours (all >= 3:1 on white).
const LIGHT: Record<BucketKey, string> = {
  capacity: "#0a3d73", energy: "#1060b0", delivery: "#3a85c9", adjustments: "#b7791f",
  taxes: "#7a8896", surcharge: "#d62d2d", unmapped: "#7b5ea7",
};
const PILL = { est: "pill.est", printed: "pill.printed", other: "pill.other" } as const;

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------
let data: AppData;
const loaded = fetch("./data.json").then((r) => r.json()).then((d) => (data = d));

type CheckState =
  | { t: "none" }
  | { t: "early"; from: string }
  | { t: "nomatch" }
  | { t: "tou" }
  | { t: "touok"; c: TouCheck; off: number; peak: number; date: string }
  | { t: "ok"; c: SlabCheck; units: number };
interface View { r: SplitResult; payable: number; units: number; date: string; check: CheckState; includeAmounts: boolean; unexplained: number }
type ErrState =
  | { t: "fix" }
  | { t: "text"; key: Key; vars?: Record<string, string | number> }
  | { t: "mismatch"; e: ReconcileError; lines: Record<string, number> };

let view: View | null = null;
let errState: ErrState | null = null;
let summaryState: BillSummary | null = null;

// ---------------------------------------------------------------------------
// Fields: live formatting and inline validation
// ---------------------------------------------------------------------------
const AMOUNT_FIELDS: { name: string; req?: boolean; neg?: boolean }[] = [
  { name: "cost", req: true }, { name: "payable", req: true },
  { name: "fpa", neg: true }, { name: "qta", neg: true },
  { name: "taxes" }, { name: "ed" }, { name: "gst" }, { name: "gstFpa" }, { name: "edFpa" }, { name: "tv" },
  { name: "surcharge" }, { name: "other" },
];
const fieldErr: Record<string, FieldError> = {};

const labelText = (name: string) => inputOf(name).closest("label")?.querySelector("span")?.textContent ?? name;

function msgEl(name: string): HTMLElement {
  let m = document.getElementById("m-" + name);
  if (!m) {
    m = el("p", "msg");
    m.id = "m-" + name;
    m.hidden = true;
    inputOf(name).closest("label")!.after(m);
    inputOf(name).setAttribute("aria-describedby", m.id);
  }
  return m;
}

function paintField(name: string) {
  const e = fieldErr[name] ?? "";
  const m = msgEl(name);
  inputOf(name).setAttribute("aria-invalid", String(e !== ""));
  if (e) {
    m.textContent = name === "date" ? t("err.date") : (name === "units" || name === "offUnits" || name === "peakUnits") ? t("err.units") : t(`v.${e}` as Key);
    m.hidden = false;
  } else {
    m.hidden = true;
  }
}

function validateField(name: string): FieldError {
  const inp = inputOf(name);
  let e: FieldError;
  if (name === "date") e = inp.value ? "" : "req";
  else if (name === "units" || name === "offUnits" || name === "peakUnits") e = inp.value.trim() === "" || /^\d+(\.\d)?$/.test(inp.value.trim()) ? "" : "num";
  else {
    const f = AMOUNT_FIELDS.find((x) => x.name === name)!;
    e = validateAmount(inp.value, !!f.req, !!f.neg);
  }
  fieldErr[name] = e;
  paintField(name);
  return e;
}

for (const f of AMOUNT_FIELDS) {
  const inp = inputOf(f.name);
  inp.addEventListener("input", () => {
    formatAmountLive(inp, !!f.neg);
    inp.classList.remove("filled");
    if (fieldErr[f.name]) validateField(f.name); // clear the message as soon as it is fixed
  });
  inp.addEventListener("blur", () => validateField(f.name));
}
for (const n of ["date", "units", "offUnits", "peakUnits"]) {
  inputOf(n).addEventListener("blur", () => validateField(n));
  inputOf(n).addEventListener("input", () => { if (fieldErr[n]) validateField(n); });
}

/** Rupees in a field as paise; 0 when empty. Only call after validation. */
const money = (name: string): number => {
  const f = AMOUNT_FIELDS.find((x) => x.name === name);
  const v = parseAmount(inputOf(name).value, !!f?.neg);
  return v === null ? 0 : toPaise(v);
};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
function renderError() {
  errorEl.replaceChildren();
  if (!errState) { errorEl.hidden = true; return; }
  const s = errState;
  if (s.t === "fix") errorEl.append(el("p", undefined, t("err.fix")));
  else if (s.t === "text") errorEl.append(el("p", undefined, t(s.key, s.vars)));
  else {
    errorEl.append(el("p", undefined, t("err.mismatch", { total: rs(s.e.total), payable: rs(s.e.payable) })));
    const ul = el("ul");
    for (const h of mismatchHints(s.e.diff, s.e.payable, s.lines)) {
      const text =
        h.code === "short" ? t("hint.short", { amount: rs(h.amount) })
        : h.code === "over" ? t("hint.over", { amount: rs(h.amount) })
        : h.code === "dup" ? t("hint.dup", { line: h.line, amount: rs(h.amount) })
        : t("hint.afterDue");
      ul.append(el("li", undefined, text));
    }
    if (ul.childElementCount) errorEl.append(ul);
    // A way forward: show the split anyway, with the difference counted under "Other lines".
    const anyway = el("button", "secondary", t("err.anyway"));
    anyway.type = "button";
    anyway.addEventListener("click", () => { void onSubmit(new Event("submit"), true); });
    errorEl.append(el("p", "err-help", t("err.anywayHelp", { amount: rs(Math.abs(s.e.diff)) })), anyway);
  }
  errorEl.hidden = false;
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------
function activeBuckets(r: SplitResult) {
  // A printed line that is zero on this bill (no surcharge, say) is left out rather than shown as 0%.
  const keys = BUCKETS.filter((b) => b.kind === "est" || r.buckets[b.key] !== 0);
  // Shares are of the charges; credits (negative adjustments) are noted separately.
  const base = keys.reduce((a, b) => a + Math.max(r.buckets[b.key], 0), 0) || 1;
  return { keys, base };
}

function donut(r: SplitResult, rows: { key: BucketKey; label: string; pct: number }[], payable: number): HTMLElement {
  const wrap = el("div", "donut");
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 120 120");
  svg.setAttribute("role", "img");
  // Text alternative: every group with its share, so the chart is not colour-only.
  svg.setAttribute("aria-label", t("donut.alt", { list: rows.map((x) => `${x.label} ${Math.round(x.pct)}%`).join(", ") }));
  const R = 46, C = 2 * Math.PI * R;
  let offset = 0;
  for (const row of rows) {
    const len = (Math.max(r.buckets[row.key], 0) / activeBuckets(r).base) * C;
    if (len <= 0) continue;
    const c = document.createElementNS(SVG, "circle");
    c.setAttribute("class", "seg");
    c.setAttribute("cx", "60"); c.setAttribute("cy", "60"); c.setAttribute("r", String(R));
    c.setAttribute("fill", "none"); c.setAttribute("stroke-width", "16");
    c.style.stroke = cssColor(row.key);
    c.setAttribute("stroke-dasharray", `${Math.max(len - 1, 0)} ${C}`);
    c.setAttribute("stroke-dashoffset", String(-offset));
    c.setAttribute("transform", "rotate(-90 60 60)");
    svg.append(c);
    offset += len;
  }
  const t1 = document.createElementNS(SVG, "text");
  t1.setAttribute("x", "60"); t1.setAttribute("y", "56"); t1.setAttribute("font-size", "8"); t1.setAttribute("class", "t1");
  t1.textContent = t("res.youpay");
  const t2 = document.createElementNS(SVG, "text");
  t2.setAttribute("x", "60"); t2.setAttribute("y", "70"); t2.setAttribute("font-size", "11"); t2.setAttribute("font-weight", "700"); t2.setAttribute("class", "t2");
  t2.textContent = "Rs " + Math.round(payable / 100).toLocaleString("en-PK");
  svg.append(t1, t2);
  wrap.append(svg);
  return wrap;
}

/** "18:00" as "6 pm", or in Urdu "شام 6 بجے". */
function fmtHour(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2));
  if (getLang() === "ur") return `${h >= 21 ? "رات" : "شام"} ${h % 12 || 12} بجے`;
  return `${h % 12 || 12} ${h >= 12 ? "pm" : "am"}`;
}

/** One sentence naming the peak hours for the season of `date` (YYYY-MM or YYYY-MM-DD). */
function peakWindowText(date: string): string | undefined {
  const w = data ? peakWindowFor(data.peakHours, date) : undefined;
  if (!w) return undefined;
  return t("peakwin", { season: t(`season.${w.season}` as Key), from: fmtHour(w.start), to: fmtHour(w.end) });
}

function checkCard(c: CheckState): HTMLElement | null {
  if (c.t === "none") return null;
  const card = el("div", "item check");
  const top = el("div", "top");
  top.append(el("span", undefined, t("check.title")));
  if (c.t === "early") { card.append(top, el("p", undefined, t("check.early", { date: c.from }))); return card; }
  if (c.t === "tou") { card.append(top, el("p", undefined, t("check.tou"))); return card; }
  if (c.t === "touok") {
    const ok = c.c.status === "consistent";
    top.append(el("span", `pill ${ok ? "ok" : "warn"}`, t(ok ? "check.touOk" : "check.touCheck")));
    card.classList.toggle("differs", !ok);
    card.append(top, el("p", undefined, t("check.touIntro", {
      off: c.c.offRate.toFixed(2), peak: c.c.peakRate.toFixed(2), offU: c.off, peakU: c.peak, energy: rs(c.c.energy),
    })));
    const nums = el("div", "nums");
    for (const [k, v] of [
      [t("check.touEnergy"), rs(c.c.energy)], [t("check.touBilled"), rs(c.c.billed)], [t("check.touRest"), rs(c.c.remainder)],
    ] as const) nums.append(el("span", undefined, k), el("b", undefined, ltr(v)));
    card.append(nums);
    if (c.c.remainder >= 0) card.append(el("p", undefined, t("check.touFixed", { kw: c.c.impliedKw.toFixed(1), fixed: c.c.fixedPerKw })));
    const pw = peakWindowText(c.date);
    if (pw) card.append(el("p", undefined, pw));
    card.append(el("p", "note", t("check.touNote")));
    return card;
  }
  if (c.t === "nomatch") { card.append(top, el("p", undefined, t("check.none"))); return card; }
  const ok = c.c.status === "matches";
  top.append(el("span", `pill ${ok ? "ok" : "warn"}`, t(ok ? "check.ok" : "check.diff")));
  card.classList.toggle("differs", !ok);
  card.append(top, el("p", undefined, t("check.intro", { units: c.units, slab: ltr(c.c.slab), rate: c.c.ratePerKwh.toFixed(2) })));
  const diff = c.c.difference;
  const sign = diff > 0 ? "+" : diff < 0 ? "-" : "";
  const nums = el("div", "nums");
  for (const [k, v] of [
    [t("check.guide"), rs(c.c.expected)], [t("check.billed"), rs(c.c.billed)], [t("check.delta"), `${sign}${rs(Math.abs(diff))}`],
  ] as const) nums.append(el("span", undefined, k), el("b", undefined, ltr(v)));
  card.append(nums, el("p", "note", t(ok ? "check.noteOk" : "check.noteDiff")));
  return card;
}

/** "NEPRA: Determination ..., page 10" as a link, or plain text if the id is unknown. */
function sourceLine(id: string, page?: string): HTMLElement | undefined {
  const s = data.sources[id];
  if (!s) return undefined;
  const p = el("p", "src-line");
  p.append(document.createTextNode(`${t("src.source")} `));
  const a = el("a", undefined, `${s.publisher}: ${s.title}`);
  a.href = s.url;
  a.rel = "noopener";
  a.target = "_blank";
  a.setAttribute("dir", "ltr"); // document titles are in English
  p.append(a);
  if (page) p.append(el("span", "pg", t("src.page", { page })));
  return p;
}

/**
 * One card that says, for every group on screen, whether it is estimated or printed
 * on the bill, what the estimate rests on, and which document and page it comes from.
 * Everything is read from data.json, so it cannot drift from the numbers in use.
 */
function sourcesCard(rows: { key: BucketKey; kind: string; label: string }[], check: CheckState, date: string): HTMLElement {
  const card = el("div", "item sources");
  card.append(el("p", "card-title", t("src.title")), el("p", "caveat in-card", t("caveat")));

  // As-of: the NEPRA row that applies on the bill date, the tariff guide's start date, and when we last checked.
  const on = carriedFrom(data.components, "IESCO", date) ?? date;
  const comp = data.components.find((c) => c.disco === "IESCO" && c.from <= on && on <= c.to);
  const guide = data.tariff[0];
  const used = new Set<string>([comp?.source ?? "", guide?.source ?? ""]);
  if (comp && guide) {
    const checked = [...used].map((id) => data.sources[id]?.retrieved ?? "").filter(Boolean).sort().pop();
    card.append(el("p", "asof", t("src.asof", {
      from: fmtDate(comp.from), to: fmtDate(comp.to), guide: fmtDate(guide.from), checked: checked ? fmtDate(checked) : "-",
    })));
  }

  const list = el("ul", "src-list");
  const add = (names: string, pill: "est" | "printed", label: string, text: string, sources: (HTMLElement | undefined)[]) => {
    const li = el("li");
    const head = el("div", "src-head");
    head.append(el("b", undefined, names), el("span", `pill ${pill}`, label));
    li.append(head, el("p", undefined, text));
    sources.forEach((s) => s && li.append(s));
    list.append(li);
  };
  const join = (xs: string[]) => xs.join(getLang() === "ur" ? "، " : ", ");

  const estimated = rows.filter((x) => x.kind === "est").map((x) => x.label);
  if (estimated.length && comp) {
    const rt = componentRates(data.components, "IESCO", date);
    add(join(estimated), "est", t(PILL.est), t("src.split", {
      cap: rt.capacity.toFixed(2), en: rt.energy.toFixed(2), del: rt.delivery.toFixed(2),
    }), [sourceLine(comp.source, comp.page)]);
  }
  const printed = rows.filter((x) => x.kind !== "est").map((x) => x.label);
  if (printed.length) add(join(printed), "printed", t(PILL.printed), t("src.printed"), []);

  if (check.t === "ok") {
    add(t("check.title"), "printed", t("src.pillGuide"), t("src.rate"), [sourceLine(guide.source, guide.page)]);
  } else if (check.t === "touok" || check.t === "tou") {
    const w = data.peakHours.find((x) => x.source);
    add(t("src.touTitle"), "est", t("src.pillTou"), t("src.tou"), [sourceLine(guide.source, guide.page), w ? sourceLine(w.source!) : undefined]);
  }
  card.append(list);
  return card;
}

/** The one button under the summary: offered after a photo is read, until the explanation is on screen. */
function syncExplain() {
  const read = readCard?.t === "check";
  explainBtn.hidden = !read || figuresEl.open || view !== null;
  const key: Key = read ? "fig.check" : "fig.type";
  figuresLabel.dataset.i18n = key;
  figuresLabel.textContent = t(key);
}
figuresEl.addEventListener("toggle", () => syncExplain());
explainBtn.addEventListener("click", () => { void onSubmit(new Event("submit")); });

function renderResult() {
  resultEl.replaceChildren();
  syncExplain();
  if (!view) { resultEl.hidden = true; return; }
  const { r, payable, units, check, date } = view;
  const { keys, base } = activeBuckets(r);
  // The entered lines did not match the amount payable: say so, and where the difference was put.
  if (view.unexplained)
    resultEl.append(el("p", "gap-note", t(view.unexplained < 0 ? "gap.over" : "gap.short", { amount: rs(Math.abs(view.unexplained)) })));
  const rows = keys.map((b) => ({
    key: b.key, kind: b.kind, label: t(`b.${b.key}` as Key), short: t(`s.${b.key}` as Key),
    pct: (r.buckets[b.key] / base) * 100,
  }));

  // The bill is newer than the NEPRA rates we hold: say which ones the estimate uses.
  const carried = carriedFrom(data.components, "IESCO", date);
  if (carried) resultEl.append(el("p", "gap-note", t("carried", { date: fmtDate(carried) })));

  // 1. Donut and legend
  const summary = el("div", "summary");
  summary.append(donut(r, rows, payable));
  const legend = el("ul", "legend");
  for (const row of rows) {
    const li = el("li");
    const sw = el("i");
    sw.style.background = cssColor(row.key);
    li.append(sw, el("span", undefined, row.short), el("b", undefined, `${Math.round(row.pct)}%`));
    legend.append(li);
  }
  summary.append(legend);
  resultEl.append(summary);

  // 2. Where does your Rs 100 go?
  const counts = rupeeHundred(rows.map((x) => r.buckets[x.key]));
  const hundred = el("div", "item");
  hundred.append(el("p", "card-title", t("hundred.title")), el("p", "card-sub", t("hundred.sub")));
  const grid = el("div", "hundred");
  grid.setAttribute("aria-hidden", "true"); // the same numbers are in the legend
  rows.forEach((x, i) => {
    for (let n = 0; n < counts[i]; n++) {
      const sq = el("i");
      sq.style.background = cssColor(x.key);
      grid.append(sq);
    }
  });
  const wrap = el("div", "hundred-wrap");
  const key = el("ul", "hundred-key");
  rows.forEach((x, i) => {
    const li = el("li");
    const sw = el("i");
    sw.style.background = cssColor(x.key);
    li.append(sw, el("span", undefined, x.short), el("b", undefined, `Rs ${counts[i]}`));
    key.append(li);
  });
  wrap.append(grid, key);
  hundred.append(wrap);
  if (units > 0) hundred.append(el("p", "unit-note", t("per.total", { amount: rsPlain(payable / 100 / units) })));
  resultEl.append(hundred);

  // Units month by month, when the photo showed the bill's history table.
  const history = summaryState && historyCard(summaryState);
  if (history) resultEl.append(history);

  // 3. Rate check
  const cc = checkCard(check);
  if (cc) resultEl.append(cc);

  // 4. One card per group, with plain-language help
  for (const row of rows) {
    const paise = r.buckets[row.key];
    const item = el("div", "item");
    const top = el("div", "top");
    const name = el("span", "name");
    const sw = el("i");
    sw.style.background = cssColor(row.key);
    name.append(sw, document.createTextNode(row.label));
    top.append(name, el("span", undefined, `${rs(paise)} · ${row.pct.toFixed(1)}%`));
    const bar = el("div", "bar");
    const fill = el("span");
    fill.style.width = `${Math.max(0, Math.min(100, row.pct))}%`;
    fill.style.background = cssColor(row.key);
    bar.append(fill);
    const meta = el("div", "meta");
    meta.append(el("span", `pill ${row.kind === "est" ? "est" : row.kind}`, t(PILL[row.kind])));
    if (units > 0) meta.append(el("span", "unit-note", t("per.unit", { amount: rsPlain(paise / 100 / units) })));
    item.append(top, bar, meta);
    const d = el("details", "help");
    d.append(el("summary", undefined, t("help.toggle")), el("p", undefined, t(`help.${row.key}` as Key)));
    item.append(d);
    resultEl.append(item);
  }

  // 5. Rounding and credits
  if (r.rounding !== 0) {
    const rd = el("div", "rounding");
    rd.append(el("span", undefined, t("rounding")), el("span", undefined, rs(r.rounding)));
    resultEl.append(rd);
  }
  const credits = keys.reduce((a, b) => a + Math.min(r.buckets[b.key], 0), 0);
  if (credits < 0) resultEl.append(el("p", "muted-note", t("credit", { amount: rs(-credits) })));

  // 6. Share as an image
  const shareRow = el("div", "share-row");
  const btn = el("button", undefined, t("share.btn"));
  btn.type = "button";
  const lab = el("label");
  const cb = el("input");
  cb.type = "checkbox";
  cb.checked = view.includeAmounts;
  cb.addEventListener("change", () => { if (view) view.includeAmounts = cb.checked; });
  lab.append(cb, document.createTextNode(t("share.amounts")));
  const status = el("p", "share-status");
  status.setAttribute("role", "status");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    status.textContent = t("share.busy");
    try {
      const out = await shareOrDownload(await makeShareImage(shareData(rows, cb.checked, payable, counts)), t("share.title"));
      status.textContent = out === "shared" ? t("share.shared") : t("share.ready");
    } catch {
      status.textContent = t("err.generic");
    } finally {
      btn.disabled = false;
    }
  });
  shareRow.append(btn, lab);
  resultEl.append(shareRow, status, el("p", "muted-note", t("share.note")));

  // 7. What is estimated, and where each number comes from
  resultEl.append(sourcesCard(rows, check, date));
  resultEl.hidden = false;
}

function shareData(
  rows: { key: BucketKey; short: string; pct: number }[], amounts: boolean, payable: number, counts: number[],
): ShareImageData {
  const r = view!.r;
  return {
    rtl: getLang() === "ur",
    title: t("share.title"),
    subtitle: t("share.sub"),
    legend: rows.map((x) => ({
      label: x.short, pct: x.pct, color: LIGHT[x.key], amount: amounts ? rs(r.buckets[x.key]) : null,
    })),
    centerTop: t("res.youpay"),
    centerBottom: amounts ? "Rs " + Math.round(payable / 100).toLocaleString("en-PK") : "100%",
    hundredTitle: t("hundred.title"),
    hundredSub: t("hundred.sub"),
    squares: rows.map((x, i) => ({ color: LIGHT[x.key], count: counts[i] })),
    footer: t("share.foot"),
  };
}

// ---------------------------------------------------------------------------
// Plain-words summary (from a photo)
// ---------------------------------------------------------------------------
/** `main` is always on the cumulative (peak + normal) units, as the bill is; `split` is the optional breakdown. */
function summaryLines(s: BillSummary): { main: string[]; split: string[] } {
  const lines: string[] = [];
  const split: string[] = [];
  if (s.units !== undefined) {
    lines.push(s.billMonth ? t("sum.units", { units: s.units, month: fmtMonth(s.billMonth) }) : t("sum.units0", { units: s.units }));
    if (s.avgUnits !== undefined && s.vsAvgPct !== undefined) {
      lines.push(
        Math.abs(s.vsAvgPct) < 3 ? t("sum.same", { avg: s.avgUnits })
        : s.vsAvgPct > 0 ? t("sum.more", { pct: s.vsAvgPct, avg: s.avgUnits })
        : t("sum.less", { pct: -s.vsAvgPct, avg: s.avgUnits }),
      );
    }
  }
  if (s.unitsPartial) lines.push(t("sum.checkUnits"));
  if (s.peakUnits === undefined && s.registers) {
    split.push(t("sum.regs", { a: s.registers[0], b: s.registers[1], t: s.registers.reduce((x, y) => x + y, 0) }));
  } else if (s.peakUnits !== undefined) {
    split.push(t("sum.peak", { peak: s.peakUnits, pct: s.peakPct ?? 0 }));
    if (s.offPeakUnits !== undefined) split.push(t("sum.off", { off: s.offPeakUnits }));
  }
  const pw = s.billMonth ? peakWindowText(s.billMonth) : undefined;
  if (pw && (s.peakUnits !== undefined || s.registers)) split.push(pw);
  if (split.length) lines.push(t("sum.together"));
  if (s.payable !== undefined) {
    lines.push(s.dueDate ? t("sum.pay", { amount: rsPlain(s.payable), date: fmtDate(s.dueDate) }) : t("sum.pay0", { amount: rsPlain(s.payable) }));
    if (s.payableAfter !== undefined && s.lateSurcharge !== undefined) {
      lines.push(t("sum.after", { after: rsPlain(s.payableAfter), lps: rsPlain(s.lateSurcharge) }));
      if (s.payableAfterLate !== undefined && s.lateUntil) {
        lines.push(t("sum.after2", { date: fmtDate(s.lateUntil), amount: rsPlain(s.payableAfterLate) }));
      }
    }
  }
  return { main: lines, split };
}

/**
 * Month-by-month units: one bar per month with its number on top, the current bill's
 * month highlighted (added when the bill's own history table leaves it out) and a dashed
 * line at the average of the other months.
 */
function historyCard(s: BillSummary): HTMLElement | null {
  const months = chartMonths(s);
  if (months.length < 3) return null;
  const box = el("div", "item");
  const max = Math.max(...months.filter((h) => !h.missing).map((h) => h.units), 1);
  const chart = el("div", months.length > 10 ? "hist dense" : "hist");
  chart.setAttribute("role", "img");
  chart.setAttribute("aria-label", t("sum.histAlt", {
    list: months.map((h) => `${fmtMonth(h.month, "short")} ${h.missing ? "?" : h.units}`).join(", "),
  }));
  const plot = el("div", "hist-plot");
  plot.setAttribute("aria-hidden", "true");
  const bars = el("div", "hist-bars"); // bars and the average line share this box, so % heights agree
  // Two bars can share a month name (Nov last year and Nov now); add the year to those.
  const shortOf = (mo: string) => fmtMonth(mo, "short");
  const dup = new Set(months.map((h) => shortOf(h.month)).filter((v, i, a) => a.indexOf(v) !== i));
  const labelOf = (mo: string) => (dup.has(shortOf(mo)) ? `${shortOf(mo)}\n'${mo.slice(2, 4)}` : shortOf(mo));
  for (const h of months) {
    const col = el("div", h.month === s.billMonth ? "hist-col now" : h.missing ? "hist-col gap" : "hist-col");
    const bar = el("div", "hist-bar");
    bar.style.height = h.missing ? "14%" : `${Math.max(2, (h.units / max) * 100)}%`;
    bar.append(el("span", "hist-val", h.missing ? "?" : String(h.units)));
    col.append(bar, el("span", "hist-month", labelOf(h.month)));
    bars.append(col);
  }
  if (s.avgUnits !== undefined) {
    const line = el("div", "hist-avg");
    line.style.bottom = `${Math.min(100, (s.avgUnits / max) * 100)}%`;
    bars.append(line);
  }
  plot.append(bars);
  chart.append(plot);
  box.append(el("p", "card-sub", t("sum.hist")), chart);
  if (s.avgUnits !== undefined) box.append(el("p", "hist-note", t("sum.histAvg", { avg: s.avgUnits })));
  return box;
}

function renderSummary() {
  summaryEl.replaceChildren();
  if (!summaryState) { summaryEl.hidden = true; return; }
  const s = summaryState;
  const box = el("div", "plain");
  box.append(el("h2", undefined, t("sum.title")));
  const { main, split } = summaryLines(s);
  if (main.length + split.length === 0) { summaryEl.hidden = true; return; }
  const ul = el("ul");
  main.forEach((l, i) => ul.append(el("li", i === 0 ? "big" : undefined, l)));
  box.append(ul);
  if (split.length) {
    // Optional: the bill itself is on the combined units, so the split is one tap away.
    const d = el("details", "help");
    d.append(el("summary", undefined, t("sum.splitToggle")));
    split.forEach((l) => d.append(el("p", undefined, l)));
    box.append(d);
  }

  summaryEl.append(box);
  summaryEl.hidden = false;
}

// Time-of-use fields only show for a time-of-use meter; the total units follow the two readings.
const kindSel = form.elements.namedItem("kind") as HTMLSelectElement;
const touBox = $("tou-fields");
function syncTou() { touBox.hidden = kindSel.value !== "tou"; }
kindSel.addEventListener("change", syncTou);
function syncTotal() {
  const off = inputOf("offUnits").value.trim(), peak = inputOf("peakUnits").value.trim();
  if (off === "" && peak === "") return;
  const n = (Number(off) || 0) + (Number(peak) || 0);
  if (Number.isFinite(n)) inputOf("units").value = String(Math.round(n * 10) / 10);
}
for (const n of ["offUnits", "peakUnits"]) inputOf(n).addEventListener("input", syncTotal);

// ---------------------------------------------------------------------------
// Split
// ---------------------------------------------------------------------------
/** Time-of-use check from the two unit fields; without both, only the "skipped" note. */
function touCheck(date: string, billed: number): CheckState {
  const off = Number(inputOf("offUnits").value.trim() || 0);
  const peak = Number(inputOf("peakUnits").value.trim() || 0);
  const from = data.tariff[0]?.from ?? "";
  if (off + peak <= 0) return { t: "tou" };
  if (date < from) return { t: "early", from };
  try {
    return { t: "touok", c: checkTouCharge(data.tariff, off, peak, billed), off, peak, date };
  } catch {
    return { t: "tou" };
  }
}

function checkFor(date: string, units: number, billed: number, kind: ConsumerKind): CheckState {
  const from = data.tariff[0]?.from ?? "";
  if (date < from) return { t: "early", from };
  try {
    return { t: "ok", c: checkCostOfElectricity(data.tariff, units, billed, kind), units };
  } catch {
    return { t: "nomatch" };
  }
}

/** `accept`: the person chose to see the split although the lines do not match the amount payable. */
/** The entered lines as the split takes them (everything except the rates and the unmapped lines). */
function lineInput() {
  return {
    energyCharge: money("cost"), amountPayable: money("payable"),
    fpaGroup: money("fpa") + money("gstFpa") + money("edFpa"),
    adjustments: { fpa: money("fpa"), qta: money("qta") },
    taxes: { total: money("taxes"), ed: money("ed"), gst: money("gst"), gstFpa: money("gstFpa"), edFpa: money("edFpa"), tv: money("tv") },
    surcharge: money("surcharge"),
  };
}

async function onSubmit(e: Event, accept = false) {
  e.preventDefault();
  errState = null;
  view = null;
  renderResult();
  renderError();

  // Check every field first, so all problems show at once.
  const names = ["date", "cost", "payable", "units", "offUnits", "peakUnits", ...AMOUNT_FIELDS.map((f) => f.name).filter((n) => n !== "cost" && n !== "payable")];
  const bad = names.filter((n) => validateField(n) !== "");
  if (bad.length) {
    errState = { t: "fix" };
    figuresEl.open = true;
    renderError();
    inputOf(bad[0]).focus();
    return;
  }

  try {
    await loaded;
    const date = inputOf("date").value;
    const energyCharge = money("cost");
    const amountPayable = money("payable");
    if (energyCharge <= 0 || amountPayable <= 0) throw new Error("amounts");
    const units = Number(inputOf("units").value.trim() || 0);
    const kindValue = (form.elements.namedItem("kind") as HTMLSelectElement).value;
    const tou = kindValue === "tou";
    const kind = (tou ? "unprotected" : kindValue) as ConsumerKind;
    // Rates follow the bill month, which can be the month before the issue date (see ratesDate).
    const asOf = photoDates && date === photoDates.issue ? ratesDate(date, photoDates.month) : date;
    const rates = componentRates(data.components, "IESCO", asOf);
    const lines: Record<string, number> = {};
    for (const f of AMOUNT_FIELDS) if (f.name !== "cost" && f.name !== "payable") lines[labelText(f.name)] = money(f.name);
    const compute = (extra: number) => splitBill({
      ...lineInput(), rates,
      // `extra` is the part of the amount payable that the entered lines do not explain (0 when they match).
      unmapped: { other: money("other"), unexplained: extra },
    });
    try {
      let r: SplitResult, unexplained = 0;
      try {
        r = compute(0);
      } catch (err) {
        if (!(err instanceof ReconcileError)) throw err;
        if (!accept && !isSmallGap(err.diff, err.payable)) throw err;
        r = compute(err.diff);
        unexplained = err.diff;
      }
      view = { r, payable: amountPayable, units, date: asOf, unexplained,
        check: tou ? touCheck(date, energyCharge) : units > 0 ? checkFor(date, units, energyCharge, kind) : { t: "none" }, includeAmounts: false };
      renderResult();
      outEl.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      if (err instanceof ReconcileError) errState = { t: "mismatch", e: err, lines };
      else throw err;
    }
  } catch (err) {
    if (!errState) {
      errState =
        err instanceof RatesError ? { t: "text", key: "err.rates", vars: { date: inputOf("date").value } }
        : err instanceof Error && err.message === "amounts" ? { t: "text", key: "err.main" }
        : { t: "text", key: "err.generic" };
    }
  }
  if (errState) figuresEl.open = true;
  renderError();
  if (errState) errorEl.scrollIntoView({ behavior: "smooth", block: "center" });
}
form.addEventListener("submit", (e) => { void onSubmit(e); });

// ---------------------------------------------------------------------------
// Photo upload
// ---------------------------------------------------------------------------
const photo = $<HTMLInputElement>("photo");
const progressBox = $("progress");
const progressFill = $("progress-fill");
const progressText = $("progress-text");
const uploadMsg = $("upload-msg");

function say(key: Key | null, bad = false, vars?: Record<string, number>) {
  uploadMsg.hidden = key === null;
  if (key) {
    uploadMsg.textContent = t(key, vars);
    uploadMsg.classList.toggle("bad", bad);
  }
}

// ---------------------------------------------------------------------------
// "Check what we read": after a photo, say which figures the bill's own numbers back up
// ---------------------------------------------------------------------------
type Verdict = "ok" | "check" | "missing";
type UnitsWhy = "history" | "tariff" | "differs" | "partial" | "none";
interface ReadCheck {
  units: Verdict; unitsWhy: UnitsWhy; tableUnits?: number;
  payable: Verdict; payableWhy: "late" | "lines" | "none";
  lines: Verdict; gap: number; // paise, payable minus what the lines add up to
  photoUrl?: string;
}
type ReadCard = { t: "check"; c: ReadCheck; tips?: boolean } | { t: "tips" };
let readCard: ReadCard | null = null;
let photoUrl: string | undefined; // the person's own photo, kept in memory only so they can compare; never uploaded

const readCheckEl = $<HTMLElement>("read-check");
const AMOUNT_NAMES = AMOUNT_FIELDS.map((f) => f.name);

/** Mark boxes the person should look at again; typing in a box clears its mark. */
function setDoubt(names: string[]) {
  for (const n of [...AMOUNT_NAMES, "units"]) inputOf(n).classList.toggle("doubt", names.includes(n) && inputOf(n).value !== "");
}
for (const n of [...AMOUNT_NAMES, "units"]) inputOf(n).addEventListener("input", () => inputOf(n).classList.remove("doubt"));

/** Does the tariff guide agree with these units and this cost? Only a clear match counts as backing. */
function tariffBacksUnits(units: number): boolean {
  const date = inputOf("date").value;
  const cost = money("cost");
  if (!date || cost <= 0) return false;
  const kindValue = kindSel.value;
  const st = kindValue === "tou" ? touCheck(date, cost) : checkFor(date, units, cost, kindValue as ConsumerKind);
  return (st.t === "ok" && st.c.status === "matches") || (st.t === "touok" && st.c.status === "consistent");
}

function readCheckFor(p: ParsedBill): ReadCheck {
  const input = lineInput();
  const haveLines = input.energyCharge > 0 && input.amountPayable > 0;
  const gap = haveLines ? linesGap(input) : 0;
  const lines: Verdict = !haveLines ? "missing" : Math.abs(gap) <= TOLERANCE_PAISE ? "ok" : "check";

  let units: Verdict = "missing", unitsWhy: UnitsWhy = "none", tableUnits: number | undefined;
  if (p.units !== undefined) {
    const a = unitsAgree(p);
    tableUnits = a.tableUnits;
    if (a.result === "yes") { units = "ok"; unitsWhy = "history"; }
    else if (a.result === "no") { units = "check"; unitsWhy = "differs"; }
    else if (tariffBacksUnits(p.units)) { units = "ok"; unitsWhy = "tariff"; }
    else if (p.unitsPartial) { units = "check"; unitsWhy = "partial"; }
    else units = "check";
  }

  const late = payableAgrees(p);
  let payable: Verdict = "missing", payableWhy: ReadCheck["payableWhy"] = "none";
  if (p.payable !== undefined) {
    if (late === "yes") { payable = "ok"; payableWhy = "late"; }
    else if (lines === "ok") { payable = "ok"; payableWhy = "lines"; }
    else payable = "check";
  }
  return { units, unitsWhy, tableUnits, payable, payableWhy, lines, gap };
}

const clean = (c: ReadCheck) => c.units === "ok" && c.payable === "ok" && c.lines === "ok";

function renderReadCheck() {
  readCheckEl.replaceChildren();
  syncExplain();
  if (!readCard) { readCheckEl.hidden = true; return; }
  readCheckEl.hidden = false;
  const tips = () => {
    readCheckEl.append(el("p", "rc-title rc-tips-title", t("rc.tips.title")));
    const ul = el("ul", "rc-tips");
    for (const k of ["rc.tip1", "rc.tip2", "rc.tip3", "rc.tip4"] as const) ul.append(el("li", undefined, t(k)));
    readCheckEl.append(ul);
  };
  if (readCard.t === "tips") { tips(); return; }
  const c = readCard.c;
  readCheckEl.append(el("p", "rc-title", t("rc.title")), el("p", "rc-sub", t("rc.sub")));
  const pill = (v: Verdict) => el("span", `pill ${v === "ok" ? "ok" : v === "check" ? "warn" : "other"}`, t(`rc.${v}` as Key));
  const row = (label: Key, value: string, v: Verdict, why: string) => {
    const r = el("div", "rc-row");
    const top = el("div", "rc-top");
    top.append(el("span", "rc-label", t(label)), el("b", "rc-value", value), pill(v));
    r.append(top);
    if (why) r.append(el("p", "rc-why", why));
    return r;
  };
  const uText =
    c.units === "missing" ? t("rc.why.missing")
    : c.unitsWhy === "history" ? t("rc.why.history")
    : c.unitsWhy === "tariff" ? t("rc.why.tariff")
    : c.unitsWhy === "differs" ? t("rc.why.differs", { n: c.tableUnits ?? 0 })
    : c.unitsWhy === "partial" ? t("rc.why.partial")
    : t("rc.why.none");
  const pText =
    c.payable === "missing" ? t("rc.why.missing")
    : c.payableWhy === "late" ? t("rc.why.late")
    : c.payableWhy === "lines" ? t("rc.why.add")
    : t("rc.why.compare");
  const lText =
    c.lines === "missing" ? t("rc.why.missing")
    : c.lines === "ok" ? t("rc.why.add")
    : t(c.gap < 0 ? "rc.why.gapOver" : "rc.why.gapShort", { amount: rs(Math.abs(c.gap)) }) + " " + t("rc.why.compare");
  const val = (n: string) => inputOf(n).value || "-";
  readCheckEl.append(
    row("rc.units", val("units"), c.units, uText),
    row("rc.payable", val("payable") === "-" ? "-" : "Rs " + val("payable"), c.payable, pText),
    row("rc.lines", "", c.lines, lText),
  );
  if (photoUrl) {
    const det = el("details", "rc-photo");
    det.append(el("summary", undefined, t("rc.photo")));
    const img = el("img");
    img.src = photoUrl;
    img.alt = "";
    img.addEventListener("error", () => det.remove());
    const gone = el("button", "secondary", t("rc.photoGone"));
    gone.type = "button";
    gone.addEventListener("click", () => { dropPhoto(); renderReadCheck(); });
    det.append(el("p", "rc-note", t("rc.photoNote")), img, gone);
    readCheckEl.append(det);
  }
  if (readCard.tips) tips();
}

/** Forget the person's photo: it only ever lived in this page's memory. */
function dropPhoto() {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = undefined;
}
window.addEventListener("pagehide", dropPhoto);

const groupNum = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

/** Put what was read from the photo into the form for the user to check. */
/** The meter type the person had chosen before a photo switched the form to time-of-use, so the next photo can undo only its own switch. */
let kindBeforePhoto: string | undefined;

function fillFrom(p: ParsedBill) {
  // A new photo replaces the last one: clear what that one filled in, so no old amount, peak/off-peak
  // value or time-of-use choice can carry over into a single-meter bill (or any bill that reads less).
  for (const n of [...AMOUNT_FIELDS.map((f) => f.name), "units", "offUnits", "peakUnits", "date"]) {
    const el = form.elements.namedItem(n) as HTMLInputElement | null;
    if (el) { el.value = ""; el.classList.remove("filled", "doubt"); }
  }
  if (kindBeforePhoto !== undefined && kindSel.value === "tou") kindSel.value = kindBeforePhoto;
  kindBeforePhoto = undefined;
  const set = (name: string, v: number | undefined) => {
    if (v === undefined) return;
    const inp = inputOf(name);
    inp.value = /units$/i.test(name) ? String(v) : groupNum(v);
    inp.classList.add("filled");
  };
  set("cost", p.cost); set("payable", p.payable); set("units", p.units);
  set("offUnits", p.offPeakUnits); set("peakUnits", p.peakUnits);
  set("fpa", p.fpa); set("qta", p.qta); set("taxes", p.taxes); set("ed", p.ed); set("gst", p.gst); set("gstFpa", p.gstFpa);
  set("edFpa", p.edFpa); set("tv", p.tv); set("surcharge", p.surcharge);
  if (p.other !== undefined && p.other !== 0) set("other", p.other);
  else if (p.arrears && p.arrears > 0) set("other", p.arrears);
  // Two meter registers mean a time-of-use meter, so the single-slab rate check does not apply.
  if (p.registers && p.registers.length >= 2) { kindBeforePhoto = kindSel.value; kindSel.value = "tou"; }
  syncTou();
  const d = p.issueDate ?? p.dueDate;
  photoDates = p.issueDate && p.billMonth ? { issue: p.issueDate, month: p.billMonth } : undefined;
  if (d) { inputOf("date").value = d; inputOf("date").classList.add("filled"); }
  for (const n of Object.keys(fieldErr)) { fieldErr[n] = ""; paintField(n); }
}

photo.addEventListener("change", async () => {
  const file = photo.files?.[0];
  if (!file) return;
  say(null);
  // Nothing from the previous bill may stay on screen.
  readCard = null; view = null; errState = null; summaryState = null;
  figuresEl.open = false;
  dropPhoto(); renderReadCheck(); renderSummary(); renderResult(); renderError(); setDoubt([]);
  progressBox.hidden = false;
  progressFill.style.width = "0%";
  progressText.textContent = t("upload.loading");
  try {
    // Loaded only now, so the large OCR engine is not downloaded for people who type.
    const { readBillText } = await import("./ocr");
    const texts = await readBillText(
      file,
      (p) => {
        progressFill.style.width = `${Math.round(p * 100)}%`;
        progressText.textContent = t("upload.reading", { pct: Math.round(p * 100) });
      },
      (so) => {
        // Stop reading more passes once the amounts and units are all there.
        const p = parseBillPasses(so);
        return p.cost !== undefined && p.payable !== undefined && p.units !== undefined &&
          (p.taxes !== undefined || p.fpa !== undefined || p.ed !== undefined) &&
          // A gap in the 12-month table means a row was missed: allow one more pass for it, but no more,
          // since a row the reader cannot see is not found by repeating the reading.
          (historyGaps(p.history) === 0 || so.length >= 3) &&
          // One reading may stop here only when it already shows the table of past months and has both
          // late-payment amounts (or neither). Otherwise a second reading is made, as it was before.
          (so.length >= 2 || (p.history.length >= 3 && (p.payableAfter === undefined) === (p.payableAfterLate === undefined)));
      },
    );
    const parsed = parseBillPasses(texts); // the recognised text is dropped after this line
    // Count only the amounts the split needs; dates and history alone are not enough.
    const core = ["cost", "payable", "units", "fpa", "qta", "taxes", "ed", "gst", "gstFpa", "edFpa", "tv", "surcharge"] as const;
    const found = core.filter((k) => parsed[k] !== undefined).length;
    if (found === 0 && parsed.history.length === 0) { say("upload.none", true); readCard = { t: "tips" }; renderReadCheck(); figuresEl.open = true; return; }
    fillFrom(parsed);
    summaryState = summarize(parsed);
    renderSummary(); // hidden when there is nothing to say
    const needed = parsed.cost === undefined || parsed.payable === undefined;
    await loaded;
    const check = readCheckFor(parsed);
    if (!isPdf(file)) photoUrl = URL.createObjectURL(file); // a PDF is not shown back: the person still has the file
    readCard = { t: "check", c: check };
    // Boxes to look at again: the units when they are not backed up, every filled amount when the lines do not add up.
    setDoubt([...(check.units === "check" ? ["units"] : []), ...(check.lines === "check" ? AMOUNT_NAMES : [])]);
    renderReadCheck();
    if (found < 4 || needed) { say("upload.partial", true, { n: found }); readCard = { t: "check", c: check, tips: true }; renderReadCheck(); }
    else if (parsed.units === undefined) say("upload.noUnits", true);
    else if (clean(check)) say("upload.allok");
    else say("upload.done");
    // The boxes stay folded only when every figure is backed up and nothing needed is missing.
    figuresEl.open = found < 4 || needed || !inputOf("date").value || !clean(check);
    if (!summaryEl.hidden) summaryEl.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    say(isPdf(file) && err instanceof PdfOpenError ? "upload.pdfFail" : "upload.fail", true);
    readCard = { t: "tips" }; renderReadCheck();
    figuresEl.open = true;
  } finally {
    progressBox.hidden = true;
    photo.value = ""; // forget the file
  }
});

// ---------------------------------------------------------------------------
// Language, theme and start-up
// ---------------------------------------------------------------------------
function refreshAll() {
  for (const n of Object.keys(fieldErr)) paintField(n);
  renderReadCheck();
  renderError();
  renderSummary();
  renderResult();
}

document.querySelectorAll<HTMLButtonElement>(".lang button").forEach((b) =>
  b.addEventListener("click", () => { setLang(b.dataset.lang as Lang); refreshAll(); }),
);

initTheme();
setLang(initialLang(), false);

if ("serviceWorker" in navigator) {
  if (import.meta.env.PROD) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  } else {
    // In dev, a leftover worker would serve stale files, so remove any.
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
  }
}
