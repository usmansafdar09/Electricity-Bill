/**
 * Second OCR engine: PaddleOCR (PP-OCRv4 mobile models, open source, Apache-2.0), run on the
 * device with onnxruntime-web (WebAssembly). It reads phone photos and bill screenshots much
 * better than Tesseract, and it needs no OpenCV: the text-box step below is a small flood fill.
 *
 * PRIVACY: same as ocr.ts. The models and the runtime are served from this app (public/ocr),
 * and the photo is never sent anywhere.
 *
 * Two models: a detector that finds text boxes, and a recognizer that reads each box.
 * This file only returns TEXT. The numbers are still checked by the parser and by the
 * reconcile-or-refuse rule (the split must match the payable amount), so a misread cannot slip through.
 */

import type * as Ort from "onnxruntime-web";

interface Box { x: number; y: number; w: number; h: number }
interface Engine { ort: typeof Ort; det: Ort.InferenceSession; rec: Ort.InferenceSession; chars: string[] }

let engine: Promise<Engine> | undefined;

/** Load the runtime and both models once. `assets` is the absolute URL of the app's ocr folder. */
function load(assets: string): Promise<Engine> {
  engine ??= (async () => {
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = `${assets}ort/`;
    // One thread: multi-threading needs special server headers that static hosting does not send.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const opts = { executionProviders: ["wasm"], graphOptimizationLevel: "all" } as Ort.InferenceSession.SessionOptions;
    const [det, rec, keys] = await Promise.all([
      ort.InferenceSession.create(`${assets}paddle/det.onnx`, opts),
      ort.InferenceSession.create(`${assets}paddle/rec.onnx`, opts),
      fetch(`${assets}paddle/keys.txt`).then((r) => { if (!r.ok) throw new Error("keys"); return r.text(); }),
    ]);
    // CTC classes: 0 is "blank", then the dictionary, then the space character.
    const chars = ["", ...keys.split("\n").map((l) => l.replace(/\r$/, "")).filter((l, i, a) => l !== "" || i < a.length - 1), " "];
    return { ort, det, rec, chars };
  })();
  // A failed load (offline first use, say) must be retried next time, not cached.
  engine.catch(() => { engine = undefined; });
  return engine;
}

/** Draw `src` into a new w x h canvas and return its RGB pixels as normalised CHW floats. */
function tensorData(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, w: number, h: number,
  mean: [number, number, number], std: [number, number, number]): Float32Array {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = (d[i * 4] / 255 - mean[0]) / std[0];
    out[n + i] = (d[i * 4 + 1] / 255 - mean[1]) / std[1];
    out[2 * n + i] = (d[i * 4 + 2] / 255 - mean[2]) / std[2];
  }
  return out;
}

/** Find text boxes: threshold the detector's probability map, group touching pixels, grow each a little. */
export function boxesFrom(prob: Float32Array, w: number, h: number): Box[] {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const out: Box[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || prob[start] <= 0.3) continue;
    let sp = 0, count = 0, sum = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[sp++] = start; seen[start] = 1;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p - x) / w;
      count++; sum += prob[p];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !seen[p - 1] && prob[p - 1] > 0.3) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && !seen[p + 1] && prob[p + 1] > 0.3) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && !seen[p - w] && prob[p - w] > 0.3) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && !seen[p + w] && prob[p + w] > 0.3) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (count < 12 || bw < 3 || bh < 3 || sum / count < 0.6) continue; // specks and weak regions
    // DB boxes are shrunk; grow by area x 1.5 / perimeter (the model's own unclip rule).
    const d = (bw * bh * 1.5) / (2 * (bw + bh));
    out.push({ x: x0 - d, y: y0 - d, w: bw + 2 * d, h: bh + 2 * d });
  }
  return out;
}

/** Greedy CTC decode: best class at each step, drop repeats and blanks. */
export function decode(logits: Float32Array, steps: number, classes: number, chars: string[]): string {
  let text = "", last = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, bv = -Infinity;
    for (let c = 0; c < classes; c++) { const v = logits[t * classes + c]; if (v > bv) { bv = v; best = c; } }
    if (best !== 0 && best !== last) text += chars[best] ?? "";
    last = best;
  }
  return text;
}

/** Join the boxes that sit on the same row, left to right, one text line per row. */
export function rowsFrom(items: { text: string; box: Box }[]): string {
  const sorted = [...items].sort((a, b) => a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2));
  const rows: { y: number; h: number; parts: typeof items }[] = [];
  for (const it of sorted) {
    const cy = it.box.y + it.box.h / 2;
    const last = rows[rows.length - 1];
    if (last && Math.abs(cy - last.y) < Math.max(it.box.h, last.h) * 0.5) {
      last.parts.push(it);
      last.y = (last.y * (last.parts.length - 1) + cy) / last.parts.length;
    } else rows.push({ y: cy, h: it.box.h, parts: [it] });
  }
  return rows.map((r) => r.parts.sort((a, b) => a.box.x - b.box.x).map((p) => p.text).join(" ")).join("\n");
}

/**
 * Read all the text on `src` (a colour canvas). `assets` is the absolute URL of the ocr folder,
 * `detSide` the longest side the detector looks at (bigger finds smaller print but is slower).
 */
export async function readPaddle(src: HTMLCanvasElement, assets: string, onProgress: (p: number) => void, detSide = 1280): Promise<string> {
  const { ort, det, rec, chars } = await load(assets);
  // 1. Detector input: longest side <= detSide, both sides a multiple of 32.
  const s = Math.min(1, detSide / Math.max(src.width, src.height));
  const dw = Math.max(32, Math.round((src.width * s) / 32) * 32), dh = Math.max(32, Math.round((src.height * s) / 32) * 32);
  const dIn = tensorData(src, 0, 0, src.width, src.height, dw, dh, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const dOut = await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", dIn, [1, 3, dh, dw]) });
  const prob = dOut[det.outputNames[0]].data as Float32Array;
  onProgress(0.15);
  const boxes = boxesFrom(prob, dw, dh).map((b) => ({ x: (b.x * src.width) / dw, y: (b.y * src.height) / dh, w: (b.w * src.width) / dw, h: (b.h * src.height) / dh }));

  // 2. Recognise each box at height 48, keeping its shape.
  const items: { text: string; box: Box }[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const x = Math.max(0, b.x), y = Math.max(0, b.y);
    const w = Math.min(src.width - x, b.w), h = Math.min(src.height - y, b.h);
    if (w < 3 || h < 3 || h > 3 * w) { onProgress(0.15 + 0.85 * ((i + 1) / boxes.length)); continue; } // tall slivers are not text lines
    const rw = Math.max(16, Math.min(1920, Math.ceil((48 * w) / h)));
    const data = tensorData(src, x, y, w, h, rw, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor("float32", data, [1, 3, 48, rw]) });
    const t = out[rec.outputNames[0]];
    const [, steps, classes] = t.dims as number[];
    const text = decode(t.data as Float32Array, steps, classes, chars).trim();
    if (text) items.push({ text, box: { x, y, w, h } });
    onProgress(0.15 + 0.85 * ((i + 1) / boxes.length));
  }
  return rowsFrom(items);
}
