import { describe, expect, it } from "vitest";
import { parseAmount, validateAmount } from "./inputs";

describe("amount validation", () => {
  it("accepts plain amounts with or without commas", () => {
    expect(parseAmount("1,234.50")).toBe(1234.5);
    expect(parseAmount("15652")).toBe(15652);
  });
  it("rejects text, extra dots and more than two decimals", () => {
    expect(parseAmount("12a")).toBeNull();
    expect(parseAmount("1.2.3")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
  });
  it("handles required, negative and oversized values", () => {
    expect(validateAmount("", true, false)).toBe("req");
    expect(validateAmount("", false, false)).toBe("");
    expect(validateAmount("-5", false, false)).toBe("neg");
    expect(validateAmount("-266.67", false, true)).toBe("");
    expect(validateAmount("99,999,999", false, false)).toBe("big");
  });
});
