import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  ReconcileError, RatesError, isSmallGap, linesGap, apportion, checkCostOfElectricity, checkTouCharge, peakWindowFor, componentRates, carriedFrom, findSlab, mismatchHints, rupeeHundred, splitBill, toPaise,
  type ComponentRow, type TariffRow,
} from "./engine";

// Same sample bill and component data as the Python tests.
const root = new URL("../../", import.meta.url);
const bill = JSON.parse(readFileSync(new URL("tests/fixtures/iesco_2023-03.json", root), "utf-8"));
const data = JSON.parse(readFileSync(new URL("app/public/data.json", root), "utf-8"));
const rows: ComponentRow[] = data.components;
const tariff: TariffRow[] = data.tariff;

describe("component rates", () => {
  it("maps NEPRA components to buckets and sums to Rs28.20", () => {
    const r = componentRates(rows, "IESCO", "2026-06-15");
    expect(r.capacity).toBeCloseTo(14.3259, 4);
    expect(r.energy).toBeCloseTo(8.7861, 4);
    expect(r.delivery).toBeCloseTo(1.7993 + 3.2867, 4);
    expect(r.capacity + r.energy + r.delivery).toBeCloseTo(28.198, 3);
  });
  it("refuses a date outside the period or another DISCO", () => {
    expect(() => componentRates(rows, "IESCO", "2025-12-31")).toThrow(RatesError);
    expect(() => componentRates(rows, "LESCO", "2026-06-15")).toThrow();
  });

  it("carries the newest rates forward, and says from when", () => {
    expect(componentRates(rows, "IESCO", "2027-01-15")).toEqual(componentRates(rows, "IESCO", "2026-12-31"));
    expect(carriedFrom(rows, "IESCO", "2027-01-15")).toBe("2026-12-31");
    expect(carriedFrom(rows, "IESCO", "2026-12-31")).toBeUndefined();
    expect(carriedFrom(rows, "IESCO", "2025-01-01")).toBeUndefined();
    expect(carriedFrom(rows, "LESCO", "2027-01-15")).toBeUndefined();
  });
});

describe("apportion", () => {
  it("adds back exactly and matches the Python result", () => {
    const r = componentRates(rows, "IESCO", "2026-06-15");
    const p = apportion(toPaise(1000), r);
    expect(p.capacity).toBe(50805);
    expect(p.capacity + p.energy + p.delivery).toBe(100000);
  });
});

describe("splitBill on the sample bill", () => {
  const ln = bill.lines;
  const base = () => ({
    energyCharge: toPaise(ln.cost_of_electricity),
    rates: componentRates(rows, "IESCO", "2026-06-15"),
    adjustments: { FPA: toPaise(ln.fuel_price_adjustment), QTA: toPaise(ln.qta_dmc) },
    taxes: {
      ed: toPaise(ln.electricity_duty), gst: toPaise(ln.gst), gstFpa: toPaise(ln.gst_on_fpa),
      edFpa: toPaise(ln.electricity_duty_on_fpa), tv: toPaise(ln.tv_fee),
    },
    surcharge: toPaise(ln.fc_surcharge),
    // FPA with its GST and duty is rounded up separately by the bill.
    fpaGroup: toPaise(ln.fuel_price_adjustment) + toPaise(ln.gst_on_fpa) + toPaise(ln.electricity_duty_on_fpa),
    amountPayable: toPaise(bill.printed_totals.payable_within_due_date),
  });
  it("reconciles: lines 15651.09, the bill rounds up Rs0.91, gap 0", () => {
    const r = splitBill(base());
    expect(r.total).toBe(1565109);
    expect(r.rounding).toBe(91);
    expect(r.gap).toBe(0);
  });
  it("models two round-ups that add up to more than Rs1", () => {
    // 1000.40 -> 1001 and 10.40 -> 11: Rs1.20 of rounding on 1010.80.
    const r = splitBill({
      energyCharge: toPaise("1000.40"), rates: componentRates(rows, "IESCO", "2026-06-15"),
      adjustments: { FPA: toPaise("10.40") }, fpaGroup: toPaise("10.40"), amountPayable: toPaise(1012),
    });
    expect(r.rounding).toBe(120);
    expect(r.gap).toBe(0);
  });
  it("refuses when the amount payable does not match", () => {
    expect(() => splitBill({ ...base(), amountPayable: toPaise(16000) })).toThrow(ReconcileError);
  });
  it("keeps unmapped lines instead of guessing", () => {
    const r = splitBill({ ...base(), unmapped: { Fixed: toPaise(75) }, amountPayable: toPaise(15652 + 75) });
    expect(r.buckets.unmapped).toBe(7500);
  });
});

describe("slab check (Feb 2026 IESCO tariff guide)", () => {
  const rate = (u: number, k: "unprotected" | "protected" | "lifeline") =>
    Number(findSlab(tariff, "A-1 Residential", k, u).rate);
  it("finds unprotected slab edges", () => {
    expect(rate(100, "unprotected")).toBe(22.44);
    expect(rate(101, "unprotected")).toBe(28.91);
    expect(rate(400, "unprotected")).toBe(36.46);
    expect(rate(701, "unprotected")).toBe(47.2);
  });
  it("finds protected slabs and uses Life Line only when asked", () => {
    expect(rate(150, "protected")).toBe(13.01);
    expect(rate(40, "lifeline")).toBe(3.95);
    expect(rate(40, "protected")).toBe(10.54);
  });
  it("matches when billed equals the guide, allows Rs1 rounding", () => {
    const r = checkCostOfElectricity(tariff, 393, toPaise("14328.78"), "unprotected");
    expect(r.status).toBe("matches");
    expect(r.expected).toBe(1432878);
    expect(checkCostOfElectricity(tariff, 393, toPaise(14329), "unprotected").status).toBe("matches");
  });
  it("flags a different amount (the 2023 sample)", () => {
    expect(checkCostOfElectricity(tariff, 393, toPaise(10033), "unprotected").status).toBe("differs");
  });
  it("refuses an unknown category", () => {
    expect(() => checkCostOfElectricity(tariff, 100, 1, "unprotected", "Nope")).toThrow();
  });
});

describe("mismatch hints", () => {
  it("says a line may be missing when the lines are short", () => {
    const h = mismatchHints(50000, 1500000, {});
    expect(h[0]).toEqual({ code: "short", amount: 50000 });
  });
  it("suggests the after-due-date amount when the gap is about 3-15% of payable", () => {
    const h = mismatchHints(120000, 1500000, {}); // 8%
    expect(h.some((x) => x.code === "afterDue")).toBe(true);
    expect(mismatchHints(5000, 1500000, {}).some((x) => x.code === "afterDue")).toBe(false);
  });
  it("points at an entered line equal to an overshoot", () => {
    const h = mismatchHints(-3500, 1500000, { "TV fee": 3500, GST: 233400 });
    expect(h).toContainEqual({ code: "over", amount: 3500 });
    expect(h).toContainEqual({ code: "dup", line: "TV fee", amount: 3500 });
  });
  it("carries the size of the mismatch on the error", () => {
    try {
      splitBill({
        energyCharge: 100000, rates: componentRates(rows, "IESCO", "2026-06-15"), amountPayable: 150000,
      });
    } catch (e) {
      expect(e).toBeInstanceOf(ReconcileError);
      expect((e as ReconcileError).diff).toBe(50000);
      return;
    }
    throw new Error("expected a ReconcileError");
  });
});

describe("showing the split despite a mismatch", () => {
  const input = (payable: number, extra = 0) => ({
    energyCharge: 1000000, rates: componentRates(rows, "IESCO", "2026-06-15"),
    taxes: { total: 150000 }, unmapped: { other: 300, unexplained: extra }, amountPayable: payable,
  });
  it("treats a gap of up to Rs 10 and 0.5 % as small, and anything bigger as not small", () => {
    expect(isSmallGap(-400, 651200)).toBe(true);
    expect(isSmallGap(1000, 651200)).toBe(true);
    expect(isSmallGap(1100, 651200)).toBe(false); // over Rs 10
    expect(isSmallGap(-700, 100000)).toBe(false); // over 0.5 % of a small bill
  });
  it("reconciles once the difference is counted as an unexplained line, both over and short", () => {
    for (const payable of [1150000 - 400, 1150000 + 1300]) {
      let diff = 0;
      try { splitBill(input(payable)); } catch (e) { diff = (e as ReconcileError).diff; }
      expect(diff).not.toBe(0);
      const r = splitBill(input(payable, diff));
      expect(r.gap).toBeLessThanOrEqual(100);
      expect(r.buckets.unmapped).toBe(300 + diff);
    }
  });
});

describe("linesGap", () => {
  const rates = componentRates(rows, "IESCO", "2026-06-15");
  const lines = { energyCharge: 1000000, taxes: { total: 150000 }, adjustments: { fpa: 4000 }, fpaGroup: 4000 };
  it("is 0 when the lines match the bill, including the bill's round-up", () => {
    expect(linesGap({ ...lines, amountPayable: 1154000 })).toBe(0);
  });
  it("is the same number splitBill puts on its error, so the two can never disagree", () => {
    for (const payable of [1154000 - 400, 1154000 + 2500, 1100000]) {
      let diff = NaN;
      try { splitBill({ ...lines, rates, amountPayable: payable }); } catch (e) { diff = (e as ReconcileError).diff; }
      expect(linesGap({ ...lines, amountPayable: payable })).toBe(diff);
    }
  });
});

describe("rupee hundred", () => {
  it("always adds up to 100", () => {
    const c = rupeeHundred([509720, 312614, 180963, 152883, 258800, 150126]);
    expect(c.reduce((a, b) => a + b, 0)).toBe(100);
  });
  it("ignores credits and handles all-zero input", () => {
    expect(rupeeHundred([5000, -1000, 5000])).toEqual([50, 0, 50]);
    expect(rupeeHundred([0, 0])).toEqual([0, 0]);
  });
});

describe("time-of-use check", () => {
  it("uses the guide's peak and off-peak rates and reads the left-over as fixed charges", () => {
    // Synthetic month: 70 normal + 20 peak units, fixed charge for 3 kW at Rs 675.
    const energy = 70 * 34.53 + 20 * 46.85; // 3354.10
    const billed = toPaise(energy + 3 * 675);
    const c = checkTouCharge(tariff, 70, 20, billed);
    expect(c.offRate).toBe(34.53);
    expect(c.peakRate).toBe(46.85);
    expect(c.impliedKw).toBeCloseTo(3, 2);
    expect(c.status).toBe("consistent");
  });
  it("flags a left-over that is not a plausible kW figure", () => {
    const c = checkTouCharge(tariff, 70, 20, toPaise(70 * 34.53 + 20 * 46.85 + 500));
    expect(c.status).toBe("check");
  });
  it("flags a bill lower than the energy alone", () => {
    expect(checkTouCharge(tariff, 70, 20, toPaise(1000)).status).toBe("check");
  });
});

describe("peak window by season", () => {
  const w = data.peakHours;
  it("follows the seasonal table", () => {
    expect(peakWindowFor(w, "2026-12-20")).toMatchObject({ start: "17:00", end: "21:00" });
    expect(peakWindowFor(w, "2026-04-10")).toMatchObject({ start: "18:00", end: "22:00" });
    expect(peakWindowFor(w, "2026-07-01")).toMatchObject({ start: "19:00", end: "23:00" });
    expect(peakWindowFor(w, "2026-11")).toMatchObject({ start: "18:00", end: "22:00" });
  });
});
