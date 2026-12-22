import { describe, expect, it } from "vitest";
import { mergeParsed, parseBill, chartMonths, historyGaps, parseBillPasses, ratesDate, summarize, unitsAgree, payableAgrees } from "./billparse";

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

describe("amounts the photo lost", () => {
  it("derives the missing amount from the bill's own sums", () => {
    // Taxes line unreadable: net + FFCA + taxes = grand total gives it back.
    const text = `Net Electricity Charges 83.64 % 10000\nTaxes ###\nCurrent Bill 11950\nTotal FFCA 600\nGrand Total 12550\n`;
    const p = parseBill(text);
    expect([p.cost, p.taxes, p.fpa, p.payable]).toEqual([10000, 1950, 600, 12550]);
  });
  it("uses the printed shares when only net and grand total were read", () => {
    const text = `Net Electricity Charges 83.64 % 10000\nTaxes 16.36% ?\nCurrent Bill ??\nTotal FFCA ??\nGrand Total 12600\n`;
    const p = parseBill(text);
    expect(p.cost).toBe(10000);
    expect(p.taxes).toBe(1956); // 10000 x 16.36 / 83.64, whole rupees
    expect(p.fpa).toBe(644);
    expect(p.payable).toBe(12600);
  });
});

describe("camera misreads in the meter row", () => {
  const TAIL = "Net Electricity Charges 84.74 % 5300\nTaxes 15.26 % 950\nCurrent Bill 6250\nGrand Total 6250\n";
  it("reads 5 printed as s inside the readings", () => {
    expect(parseBill(`SP 333333 ! s1000 s1250 250\n` + TAIL).units).toBe(250);
  });
  it("takes units from long readings when the printed units are garbled", () => {
    expect(parseBill(`SP 333333 1 51000 51250 04\n` + TAIL).units).toBe(250);
  });
  it("leaves ordinary words alone", () => {
    expect(parseBill(`Sobs ssss 1000 1250 250\n` + TAIL).units).toBe(250);
  });
});

describe("parseBillPasses", () => {
  const TAIL = "Net Electricity Charges 84.74 % 5300\nTaxes 15.26 % 950\nCurrent Bill 6250\nGrand Total 6250\n";
  it("does not build a meter row out of two different passes", () => {
    // Pass A ends with a stray "3"; pass B starts with 1 and then two readings that really are one row.
    const a = "Total 3\n" + TAIL;
    const b = `SP 333333 1 51000 51250 250\n` + TAIL;
    expect(parseBillPasses([a, b]).units).toBe(250);
  });
  it("still finds amounts that only agree across passes", () => {
    const a = "Net Electricity Charges 83.64 % 10000\nGrand Total 12550\n";
    const b = "Taxes 16.36% 1950\nTotal FFCA 600\n";
    const p = parseBillPasses([a, b]);
    expect([p.cost, p.taxes, p.fpa, p.payable]).toEqual([10000, 1950, 600, 12550]);
  });
});

describe("units chart for a two-tier meter bill", () => {
  const hist = [["Jul26", 300], ["Aug26", 515], ["Sep26", 222], ["Oct26", 104]]
    .map(([m, u]) => `${m} 0 ${u} 5000 5000`).join("\n");
  const bill = (head: string) => `${head}\nREADING DATE 25 NOV 26 ISSUE DATE 26 NOV 26\nDUE DATE 02 DEC 26\nSP 333333 1 51000 51068 68\n444444 1 7000 7021 21\nNet Electricity Charges 83.64 % 5300\nTaxes 16.36 % 950\nCurrent Bill 6250\nGrand Total 6250\n` + hist;
  it("finds the bill month from the issue date when the BILL MONTH box is unreadable", () => {
    const p = parseBill(bill("BILL MONTH fr"));
    expect(p.billMonth).toBe("2026-11");
    expect(p.units).toBe(89);
  });
  it("draws this month's bar with both registers added", () => {
    const p = parseBill(bill("BILL MONTH fr"));
    const m = chartMonths(summarize(p));
    expect(m.at(-1)).toEqual({ month: "2026-11", units: 89 });
  });
  it("replaces a history row for the same month with the bill's own total", () => {
    const p = parseBill(bill("BILL MONTH NOV 26") + "\nNov26 0 21 900 900");
    const m = chartMonths(summarize(p));
    expect(m.filter((x) => x.month === "2026-11")).toEqual([{ month: "2026-11", units: 89 }]);
  });
});

describe("meter rows from a pass that lost everything else", () => {
  it("reads units from a sparse line with no MF cell", () => {
    expect(parseBill("METER NO MF PREVIOUS PRESENT\nS-P 333333 51000 51250\n").units).toBe(250);
  });
  it("reads units even when the bill's amounts were not read in that pass", () => {
    const p = parseBill("SP 333333 | 1 51000 51250 250\nsome unrelated line\n");
    expect(p.units).toBe(250);
    expect(p.unitsPartial).toBeUndefined();
  });
  it("does not mistake an amount line for a meter row", () => {
    expect(parseBill("Grand Total 13726 1677 12049\nTaxes 16.36 % 1971\n").units).toBeUndefined();
  });
});

describe("history table and late amounts from a real-photo layout", () => {
  const row = (a: string, u: number, b: string, v: number) => `${a}   ${u}   ${u * 50}   ${u * 50}   ${b}   ${v}   ${v * 50}   ${v * 50}`;
  const HIST = [row("Nov25", 100, "May26", 200), row("Dec25", 110, "Jui26", 210), row("Jan26", 120, "Jun26", 220),
    row("Feb26", 130, "Aug26", 230), row("Mar26", 140, "Sep26", 240), row("Apr26", 150, "Oct26", 250)].join("\n");
  it("reads a month name that OCR got one letter wrong, picking the month that is missing", () => {
    const months = parseBill(HIST).history.map((h) => h.month);
    expect(months).toContain("2026-07");
    expect(months).toHaveLength(12);
    expect(historyGaps(parseBill(HIST).history)).toBe(0);
  });
  it("takes each month from whichever pass read it", () => {
    const a = row("Nov25", 100, "May26", 200).replace("200", "3a").replace("May26   3a   10000   10000", "May26   3a   10000   10000");
    const b = "May26   200   10000   10000";
    const p = parseBillPasses([a, b]);
    expect(p.history.find((h) => h.month === "2026-05")?.units).toBe(200);
  });
  it("counts months missing from the table", () => {
    expect(historyGaps([{ month: "2026-01" }, { month: "2026-02" }, { month: "2026-05" }])).toBe(2);
  });
  it("keeps the place of an unread month in the chart", () => {
    const m = chartMonths({ history: [{ month: "2026-01", units: 1, bill: 0, paid: 0 }, { month: "2026-03", units: 3, bill: 0, paid: 0 }], billMonth: undefined, units: undefined });
    expect(m.map((x) => x.month + (x.missing ? "?" : ""))).toEqual(["2026-01", "2026-02?", "2026-03"]);
  });
  const NET = "Net Electricity Charges 83.64 % 10000\nTaxes 16.36 % 1956\nCurrent Bill 11956\nTotal FFCA 600\nGrand Total 12556\n";
  it("reads the late amounts printed on the row below their dates", () => {
    const p = parseBill(NET + "PAYABLE AFTER DUE DATE   Till 07-DEC-26   After 07-DEC-26\n   13,078   13,600\n");
    expect([p.payableAfter, p.payableAfterLate, p.lateSurcharge]).toEqual([13078, 13600, 522]);
  });
  it("ignores late amounts that are not above the amount due", () => {
    const p = parseBill(NET + "Till 07-DEC-26   After 07-DEC-26\n   1,100   1,600\n");
    expect(p.payableAfter).toBeUndefined();
  });
  it("drops a history row whose units lost a digit (bill cannot be 494 Rs per unit)", () => {
    const rows = "Apr26   396   20413   20413\nMay26   34   16802   16802\nJun26   498   27570   27570";
    expect(parseBill(rows).history.map((h) => h.month)).toEqual(["2026-04", "2026-06"]);
  });
  it("lets a clean pass cancel the single-register doubt of another pass", () => {
    const clean = "SP 333333 | 1 51000 51250 250\n";
    const doubtful = "S-P 333333\nSP 444444 1 51000 51250 250\n"; // two meter-looking rows, one register read
    const p = parseBillPasses([doubtful, clean]);
    expect(p.units).toBe(250);
    expect(p.unitsPartial).toBeUndefined();
  });
  it("drops late amounts whose two tiers disagree (one misread), so another pass can supply them", () => {
    const bad = parseBillPasses([NET + "Till 07-DEC-26 12,700 After 07-DEC-26 13,100\n"]);
    expect(bad.payableAfter).toBeUndefined();
    const good = parseBillPasses([NET + "Till 07-DEC-26 12,828 After 07-DEC-26 13,100\n"]);
    expect([good.payableAfter, good.payableAfterLate]).toEqual([12828, 13100]);
    expect(parseBillPasses([NET + "Till 07-DEC-26 12,700 After 07-DEC-26 13,100\n", NET + "Till 07-DEC-26 12,828 After 07-DEC-26 13,100\n"]).payableAfter).toBe(12828);
  });
  it("takes the late amounts from the pass that agrees with the final amount due", () => {
    // Pass A has the right due amount but a misread late amount; pass B has the right late amounts
    // but misread the due amount. The merge keeps the amount due from A and the late pair from B.
    const A = NET + "Till 07-DEC-26 12,700 After 07-DEC-26 13,100\n";
    const B = NET.replace("Grand Total 12556", "Grand Total 11956") + "Till 07-DEC-26 12,828 After 07-DEC-26 13,100\n";
    const p = parseBillPasses([A, B]);
    expect([p.payable, p.payableAfter, p.payableAfterLate, p.lateSurcharge]).toEqual([12556, 12828, 13100, 272]);
  });
});

describe("ratesDate: rates follow the bill month, not the issue date", () => {
  it("uses the bill month when the bill is issued the month after (a December bill issued in January)", () => {
    expect(ratesDate("2027-01-05", "2026-12")).toBe("2026-12-15");
    expect(ratesDate("2026-07-03", "2026-06")).toBe("2026-06-15");
  });
  it("keeps the issue date when the bill month is the same month", () => {
    expect(ratesDate("2026-06-15", "2026-06")).toBe("2026-06-15");
  });
  it("keeps the issue date when the bill month is missing, odd or a misread year", () => {
    expect(ratesDate("2027-01-05")).toBe("2027-01-05");
    expect(ratesDate("2027-01-05", "2025-12")).toBe("2027-01-05");   // not the month before: ignore
    expect(ratesDate("2027-01-05", "2027-02")).toBe("2027-01-05");   // later than the issue date: ignore
    expect(ratesDate("2027-01-05", "garbage")).toBe("2027-01-05");
    expect(ratesDate("not a date", "2026-12")).toBe("not a date");
  });
  it("handles the year boundary and ordinary months", () => {
    expect(ratesDate("2026-01-09", "2025-12")).toBe("2025-12-15");
    expect(ratesDate("2026-03-02", "2026-02")).toBe("2026-02-15");
  });
});

describe("figures backed up by the bill itself", () => {
  const hist = [{ month: "2026-10", units: 104, bill: 0, paid: 0 }, { month: "2026-11", units: 89, bill: 0, paid: 0 }];
  it("units agree when the 12-month table shows the same number for the bill month", () => {
    expect(unitsAgree({ units: 89, billMonth: "2026-11", history: hist })).toEqual({ result: "yes", tableUnits: 89 });
  });
  it("units disagree, and the table's value is returned, when a digit was misread", () => {
    expect(unitsAgree({ units: 69, billMonth: "2026-11", history: hist })).toEqual({ result: "no", tableUnits: 89 });
  });
  it("is unknown when there is nothing to compare with", () => {
    expect(unitsAgree({ units: 89, billMonth: "2026-12", history: hist }).result).toBe("unknown");
    expect(unitsAgree({ units: 89, history: hist }).result).toBe("unknown");
    expect(unitsAgree({ billMonth: "2026-11", history: hist }).result).toBe("unknown");
  });
  it("payable agrees with the late-payment amounts, and flags one that does not", () => {
    expect(payableAgrees({ payable: 6937, lateSurcharge: 268, payableAfter: 7205 })).toBe("yes");
    expect(payableAgrees({ payable: 6837, lateSurcharge: 268, payableAfter: 7205 })).toBe("no");
    expect(payableAgrees({ payable: 6937 })).toBe("unknown");
  });
});

// A two-register (peak / off-peak) meter prints two rows stacked inside one table; each OCR reader lays the
// cells out differently. Every layout below came from one phone photo of the same bill (259 normal + 43 peak).
describe("stacked two-register meter table", () => {
  const layouts: Record<string, string> = {
    "readings of both rows merged on one line": `METER INFO
METER NO MF PREVIOUS READING PRESENT READING UNITS AFTERDUE PAYABLE Till 07-JAN-27 After 07-JAN-27
3-P533886 533886 770 1029 259 43 DATE 18,116 18,811
160 203
TEXT Reference No to 8118
BILL CHARGES BREAKDOWN(RS.)`,
    "each row's cells wrapped onto the next line": `METER INFO
METER NO MF PREVIOUS READING PRESENT READING UNITS PAYABLE
3-P 533886 1 259 AFTER DUE Till 07-JAN-27 After 07-JAN-27
770 1029 DATE 18,116 18,811
533886 1 43
160 203
BILL CHARGES BREAKDOWN (RS)`,
    "second row complete, first row complete": `METER NO MF PREVIOUS READING PRESENT READING UNITS
3-P 533886 1 770 1029 259
533886 1 160 203 43
BILL CHARGES BREAKDOWN (RS)`,
  };
  for (const [name, text] of Object.entries(layouts)) {
    it(`reads 259 + 43 when the ${name}`, () => {
      const p = parseBill(text);
      expect(p.registers).toEqual([259, 43]);
      expect(p).toMatchObject({ units: 302, offPeakUnits: 259, peakUnits: 43 });
    });
  }
  it("does not take a unit count as a reading (259 to 1029 is not 770 units)", () => {
    expect(parseBill(layouts["each row's cells wrapped onto the next line"]).registers).not.toContain(770);
  });
  it("reads both rows even when one reader loses the first row's readings", () => {
    const lost = `METER NO MF PREVIOUS READING PRESENT READING UNITS
3-P 533886 1 259
533886 1 160 203 43
BILL CHARGES BREAKDOWN (RS)`;
    const both = layouts["readings of both rows merged on one line"];
    const m = parseBillPasses([lost, both]);
    expect(m).toMatchObject({ units: 302, offPeakUnits: 259, peakUnits: 43 });
    expect(m.unitsPartial).toBeFalsy();
  });
});
