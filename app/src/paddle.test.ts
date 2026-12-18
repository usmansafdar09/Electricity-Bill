import { describe, expect, it } from "vitest";
import { boxesFrom, decode, rowsFrom } from "./paddle";

describe("paddle text-box finding", () => {
  // A 60 x 20 probability map with two separate text blobs and one speck.
  const w = 60, h = 20;
  const map = new Float32Array(w * h);
  const fill = (x0: number, x1: number, y0: number, y1: number, v = 0.9) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) map[y * w + x] = v;
  };
  fill(2, 20, 5, 12);   // left cell
  fill(30, 55, 5, 12);  // right cell
  fill(40, 40, 18, 18); // speck: ignored
  it("finds one box per text blob and ignores specks", () => {
    const boxes = boxesFrom(map, w, h);
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => b.w > 8 && b.h > 6)).toBe(true);
  });
  it("grows each box a little (unclip) so the glyph edges are inside", () => {
    const [left] = boxesFrom(map, w, h).sort((a, b) => a.x - b.x);
    expect(left.x).toBeLessThan(2);
    expect(left.x + left.w).toBeGreaterThan(21);
  });
  it("ignores weak regions", () => {
    const weak = new Float32Array(w * h).fill(0.4);
    expect(boxesFrom(weak, w, h)).toHaveLength(0); // above the 0.3 cut-off but below the 0.6 average
  });
});

describe("paddle CTC decode", () => {
  const chars = ["", "1", "2", "3", " "];
  const logits = (seq: number[], classes = chars.length) => {
    const out = new Float32Array(seq.length * classes);
    seq.forEach((c, t) => { out[t * classes + c] = 1; });
    return out;
  };
  it("drops blanks and collapses repeats", () => {
    expect(decode(logits([1, 1, 0, 2, 2, 0, 3]), 7, chars.length, chars)).toBe("123");
  });
  it("keeps a repeated digit when a blank separates the two", () => {
    expect(decode(logits([1, 0, 1]), 3, chars.length, chars)).toBe("11");
  });
  it("reads the space class", () => {
    expect(decode(logits([1, 4, 2]), 3, chars.length, chars)).toBe("1 2");
  });
});

describe("paddle row assembly", () => {
  const item = (text: string, x: number, y: number, h = 10) => ({ text, box: { x, y, w: 30, h } });
  it("joins boxes on the same row left to right and splits different rows", () => {
    const out = rowsFrom([item("264", 200, 102), item("Units", 10, 100), item("Total", 10, 140), item("13,726", 200, 141)]);
    expect(out).toBe("Units 264\nTotal 13,726");
  });
  it("tolerates small vertical wobble on a photo", () => {
    expect(rowsFrom([item("a", 0, 100), item("b", 40, 103), item("c", 80, 97)])).toBe("a b c");
  });
});
