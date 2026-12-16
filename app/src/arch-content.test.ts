import { describe, expect, it } from "vitest";
import { content } from "./arch-content";

// The compiler already forces both languages to have the same fields.
// These checks cover what types cannot: the lists have the same length and nothing is empty.
describe("how-it-works page text", () => {
  const { en, ur } = content;

  it("has the same number of stages, lanes, flows and steps in both languages", () => {
    expect(ur.pipeline.stages.length).toBe(en.pipeline.stages.length);
    expect(ur.where.lanes.length).toBe(en.where.lanes.length);
    expect(ur.flows.cards.map((f) => f.steps.length)).toEqual(en.flows.cards.map((f) => f.steps.length));
    expect(ur.rules.items.length).toBe(en.rules.items.length);
    expect(ur.limits.items.length).toBe(en.limits.items.length);
  });

  it("uses the same tag for each stage and step in both languages", () => {
    expect(ur.pipeline.stages.map((s) => s.tag)).toEqual(en.pipeline.stages.map((s) => s.tag));
    expect(ur.flows.cards.flatMap((f) => f.steps.map((s) => s.tag))).toEqual(en.flows.cards.flatMap((f) => f.steps.map((s) => s.tag)));
  });

  it("has no empty text", () => {
    for (const c of [en, ur]) {
      const all = JSON.stringify(c).match(/"([^"]*)"/g) ?? [];
      expect(all.some((s) => s === '""')).toBe(false);
    }
  });
});
