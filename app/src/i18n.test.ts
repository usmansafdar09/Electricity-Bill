import { describe, expect, it } from "vitest";
import { en, ur } from "./i18n";

describe("translations", () => {
  it("English and Urdu have exactly the same keys", () => {
    expect(Object.keys(ur).sort()).toEqual(Object.keys(en).sort());
  });
  it("keeps the same {placeholders} in both languages", () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(ph(ur[k]), k).toBe(ph(en[k]));
    }
  });
  it("has no empty strings", () => {
    for (const v of [...Object.values(en), ...Object.values(ur)]) expect(v.length).toBeGreaterThan(0);
  });
});
