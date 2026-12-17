import { describe, expect, it } from "vitest";
import { mergeParsed, parseBill, summarize } from "./billparse";

// Synthetic text shaped like the OCR output of the sample bill layout.
// No names, addresses or ID numbers: those are never parsed.
const TEXT = `
CONNECTION DATE CONNECTED LOAD ED(%) BILL MONTH READING DATE ISSUE DATE DUE DATE
15 JAN 21 | 1.5% | MAR 23 | 28 MAR 23 | 29 MAR 23 | 13 APR 23
MONTH UNITS BILL PAYMENT
Mar22 315 21910 21910
Apr22 LK 337.5 25571 0
May22 338 36084 0
Jun22 390 44936 44936
Jul22 344 13161 13161
Aug22 446 20513 20513
Sep22 370 14452 14452
Oct22 324 11542 11542
Nov22 468 17791 17791
Dec22 513 19902 19902
Jan23 558 21872 21872
Feb23 535 19545 19545
UNITS CONSUMED | 393 | ELECTRICITY DUTY | 169 | ARREAR/AGE 0
COST OF ELECTRICITY | 10033 | TV FEE | 35 | CURRENT BILL 15335
FUEL PRICE
ADJUSTMENT | 266.67 | GST | 2334 | TOTAL FPA 317
F.C SURCHARGE 1501.26 EXTRA TAX
QTR TARIFF ADJ/DMC 1262.16 | PAYABLE WITHIN DUE
DATE 15652
L.P.SURCHARGE 1280
PAYABLE AFTER DUE DATE 16932
GST ON FPA 46
ED ON FPA 4
IESCO GST No. 26-00-2716-001-91
`;

describe("parseBill", () => {
  const p = parseBill(TEXT);
  it("reads the amounts printed on the bill", () => {
    expect(p).toMatchObject({
      units: 393, cost: 10033, fpa: 266.67, surcharge: 1501.26, qta: 1262.16, ed: 169, tv: 35,
      gst: 2334, gstFpa: 46, edFpa: 4, arrears: 0, currentBill: 15335, totalFpa: 317,
      payable: 15652, payableAfter: 16932, lateSurcharge: 1280,
    });
  });
  it("does not take the GST registration number as the GST amount", () => {
    expect(p.gst).toBe(2334);
  });
  it("reads the dates and the bill month", () => {
    expect(p.dueDate).toBe("2023-04-13");
    expect(p.issueDate).toBe("2023-03-29");
    expect(p.billMonth).toBe("2023-03");
  });
  it("reads the 12-month history including a decimal and a prefix", () => {
    expect(p.history).toHaveLength(12);
    expect(p.history[0]).toEqual({ month: "2022-03", units: 315, bill: 21910, paid: 21910 });
    expect(p.history[1].units).toBe(337.5);
  });
  it("finds no peak split on a regular bill", () => {
    expect(p.peakUnits).toBeUndefined();
    expect(p.offPeakUnits).toBeUndefined();
  });
});

describe("peak and off-peak", () => {
  it("reads both when the words appear next to numbers", () => {
    const p = parseBill("PEAK UNITS 120\nOFF PEAK UNITS 380");
    expect(p.peakUnits).toBe(120);
    expect(p.offPeakUnits).toBe(380);
    const s = summarize(p);
    expect(s.peakPct).toBe(24);
  });
});

describe("summarize", () => {
  it("compares this month with the average of the other months", () => {
    const s = summarize(parseBill(TEXT));
    expect(s.avgUnits).toBe(Math.round((315 + 337.5 + 338 + 390 + 344 + 446 + 370 + 324 + 468 + 513 + 558 + 535) / 12));
    expect(s.vsAvgPct).toBeLessThan(0);
  });
});

// 2026 online layout. Synthetic numbers and no identifiers.
const NEW_LAYOUT = `
BILL MONTH NOV 26
READING DATE 19 NOV 26 ISSUE DATE 20 NOV 26
DUE DATE 02 DEC 26
METER NO MF PREVIOUS READING PRESENT READING UNITS
3-P 111111 1 700 770 70
222222 1 140 160 20
Total Electricity Charges 5300 Arrears 0
Subsidies 0 Installment 0
Net Electricity Charges 84.74 % 5300 Adjustments 0
Taxes 15.26 % 950 W.E Credit 0
Current Bill 6250 Lock Open Credit 0
Total FFCA 600
Grand Total 6850
L.P SURCHARGE 260 520
PAYABLE AFTER DUE DATE Till 07-DEC-26 7,110 After 07-DEC-26 7,370
Jul26 NC 0 1991 1991
Aug26 500 26000 27000
Sep26 220 12000 12000
Oct26 100 7600 7600
`;

describe("parseBill, 2026 layout", () => {
  const p = parseBill(NEW_LAYOUT);
  it("reads the breakdown", () => {
    expect(p).toMatchObject({ cost: 5300, taxes: 950, fpa: 600, currentBill: 6250, payable: 6850 });
  });
  it("reads meter registers and sums units", () => {
    expect(p.registers).toEqual([70, 20]);
    expect(p.units).toBe(90);
    // first row = normal (off-peak) hours, second = peak hours
    expect(p).toMatchObject({ offPeakUnits: 70, peakUnits: 20 });
    const s = summarize(p);
    expect(s.peakPct).toBe(22);
  });
  it("reads dates and both late tiers", () => {
    expect(p).toMatchObject({ billMonth: "2026-11", issueDate: "2026-11-20", dueDate: "2026-12-02",
      payableAfter: 7110, payableAfterLate: 7370, lateUntil: "2026-12-07", lateSurcharge: 260 });
  });
  it("does not invent 2023-only lines", () => {
    expect(p.gst).toBeUndefined();
    expect(p.other).toBeUndefined();
  });
  it("ignores months with 0 units when averaging", () => {
    const s = summarize(p);
    expect(s.avgUnits).toBe(273);
    expect(p.history.length).toBe(4);
  });
});

describe("2026 layout, noisy OCR", () => {
  it("uses the sums to choose the right amounts when a percentage is read as the amount", () => {
    const noisy = NEW_LAYOUT
      .replace("Net Electricity Charges 84.74 % 5300", "Net Electricity Charges 84.74 96 xx 5300")
      .replace("Taxes 15.26 % 950", "Taxes 16.26 % 950");
    expect(parseBill(noisy)).toMatchObject({ cost: 5300, taxes: 950, fpa: 600, payable: 6850 });
  });
  it("does not count the same meter row twice when two passes are joined", () => {
    expect(parseBill(NEW_LAYOUT + NEW_LAYOUT).registers).toEqual([70, 20]);
  });
  it("merges passes, filling gaps", () => {
    const m = mergeParsed([parseBill("Grand Total 100"), parseBill(NEW_LAYOUT)]);
    expect(m.cost).toBe(5300);
  });
});

describe("mergeParsed, cumulative units", () => {
  it("uses peak + normal as the units when another pass found only one register", () => {
    const partial = { ...parseBill(NEW_LAYOUT), registers: [70], units: 70, unitsPartial: true, offPeakUnits: undefined, peakUnits: undefined };
    delete (partial as Record<string, unknown>).offPeakUnits; delete (partial as Record<string, unknown>).peakUnits;
    const m = mergeParsed([partial, { history: [], offPeakUnits: 70, peakUnits: 20 }]);
    expect(m.units).toBe(90);
    expect(m.unitsPartial).toBeUndefined();
  });
});

describe("meter row read from a phone photo", () => {
  // Synthetic numbers only. Real photos lose the UNITS cell or wrap the readings onto the next line.
  const BASE = `
BILL MONTH NOV 26
Total Electricity Charges 5300 Arrears 0
Net Electricity Charges 84.74 % 5300 Adjustments 0
Taxes 15.26 % 950 W.E Credit 0
Current Bill 6250 Lock Open Credit 0
Total FFCA 600
Grand Total 6850
`;
  it("takes units from the readings when the UNITS cell is lost", () => {
    const text = `METER NO MF PREVIOUS READING PRESENT READING UNITS\nSP 333333 | 1 | 41000 iad Co 41250 x as oo\n` + BASE;
    expect(parseBill(text).units).toBe(250);
  });
  it("uses the wrapped readings when the printed units agree", () => {
    const text = `METER NO MF PREVIOUS READING PRESENT READING UNITS\nSP333333 1 pa © 250 SURCHARGE 500 1,000\n41000 41250\n` + BASE;
    expect(parseBill(text).units).toBe(250);
  });
  it("applies the multiplying factor", () => {
    expect(parseBill(`SP 333333 10 41000 41025\n` + BASE).units).toBe(250);
  });
  it("does not invent units from the surcharge columns", () => {
    const text = `METER NO MF PREVIOUS READING PRESENT READING UNITS\nSP333333 1 pa © 250 SURCHARGE 500 1,000\n` + BASE;
    expect(parseBill(text).units).toBeUndefined(); // 250 alone is not confirmed by readings
  });
  it("still reads a normal row once, even when two passes are joined", () => {
    const row = `SP 333333 1 41000 41250 250\n`;
    expect(parseBill(row + BASE + row).registers).toEqual([250]);
  });
  it("recovers taxes when a currency mark is read as a leading digit", () => {
    const text = `Net Electricity Charges 83.64 % 10000\nTaxes 16.36% £51950\nCurrent Bill 11950\nTotal FFCA 600\nGrand Total 12550\n`;
    const p = parseBill(text);
    expect(p.taxes).toBe(1950);
    expect(p.payable).toBe(12550);
  });
});

describe("single versus multiple meter rows", () => {
  const TAIL = "Net Electricity Charges 84.74 % 5300\nTaxes 15.26 % 950\nCurrent Bill 6250\nGrand Total 6250\n";
  it("does not warn about missing registers on a one-meter bill", () => {
    expect(parseBill(`SP 333333 1 41000 41250 250\n` + TAIL).unitsPartial).toBeUndefined();
  });
  it("warns when two meter rows are present but only one was read", () => {
    expect(parseBill(`SP 333333 1 41000 41250 250\n444444 1 ?? ?? ??\n` + TAIL).unitsPartial).toBe(true);
  });
});
