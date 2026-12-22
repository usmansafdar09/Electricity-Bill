import { describe, expect, it } from "vitest";
import { isPdf, linesFromItems } from "./pdf";

const item = (str: string, x: number, y: number, width = str.length * 5) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10 });

describe("isPdf", () => {
  it("knows a PDF by type or by name", () => {
    expect(isPdf(new File([""], "bill.PDF"))).toBe(true);
    expect(isPdf(new File([""], "x", { type: "application/pdf" }))).toBe(true);
    expect(isPdf(new File([""], "bill.jpg", { type: "image/jpeg" }))).toBe(false);
  });
});

describe("linesFromItems", () => {
  it("puts a label and its amount on one line, top row first", () => {
    const text = linesFromItems([
      item("Payable within due date", 20, 500), item("4,215", 300, 500),
      item("Units consumed", 20, 700), item("312", 300, 700),
    ]);
    expect(text.split("\n")).toEqual(["Units consumed    312", "Payable within due date    4,215"]);
  });
  it("joins touching pieces and ignores blanks", () => {
    expect(linesFromItems([item("Rs", 20, 100), item(" ", 30, 100), item("1,000", 36, 100)])).toBe("Rs 1,000");
    expect(linesFromItems([])).toBe("");
  });
});
