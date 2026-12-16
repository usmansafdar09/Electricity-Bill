/**
 * Amount fields: live thousands separators and inline validation.
 *
 * WHY: bills have many numbers and typos are the main cause of a split that
 * does not reconcile. Grouping digits as you type makes a wrong digit easy to
 * see, and checking each field on its own says exactly which one to fix.
 */
export type FieldError = "" | "req" | "num" | "neg" | "big";

/** Largest amount accepted in one field (Rs). A bill above this is a typo. */
export const MAX_AMOUNT = 10_000_000;

/** Format what the user is typing with commas, keeping the caret in place. */
export function formatAmountLive(input: HTMLInputElement, allowNeg: boolean): void {
  const raw = input.value;
  const caret = input.selectionStart ?? raw.length;
  // How many digits/dots sit before the caret: the caret is restored by this count.
  const before = raw.slice(0, caret).replace(/[^0-9.]/g, "").length;
  const neg = allowNeg && raw.trim().startsWith("-");
  const clean = raw.replace(/[^0-9.]/g, "");
  const dot = clean.indexOf(".");
  let whole = dot >= 0 ? clean.slice(0, dot) : clean;
  const frac = dot >= 0 ? clean.slice(dot + 1).replace(/\./g, "").slice(0, 2) : null;
  whole = whole.replace(/^0+(?=\d)/, "");
  const out = (neg ? "-" : "") + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac !== null ? "." + frac : "");
  if (out === raw) return;
  input.value = out;
  let pos = neg ? 1 : 0;
  let seen = 0;
  while (pos < out.length && seen < before) {
    if (/[0-9.]/.test(out[pos])) seen++;
    pos++;
  }
  input.setSelectionRange(pos, pos);
}

/** Rupees from text like "1,234.50" or "-266.67"; null when it is not a plain amount. */
export function parseAmount(text: string, allowNeg = false): number | null {
  const s = text.trim().replace(/,/g, "");
  const re = allowNeg ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/;
  return re.test(s) ? Number(s) : null;
}

/** What is wrong with one amount field, or "" when it is fine. */
export function validateAmount(text: string, required: boolean, allowNeg: boolean): FieldError {
  const s = text.trim();
  if (s === "") return required ? "req" : "";
  if (!allowNeg && s.startsWith("-")) return "neg";
  const n = parseAmount(s, allowNeg);
  if (n === null) return "num";
  if (Math.abs(n) > MAX_AMOUNT) return "big";
  return "";
}
