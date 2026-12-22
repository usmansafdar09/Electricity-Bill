/**
 * On-device bill reading (OCR).
 *
 * PRIVACY: the photo is read in the browser. The OCR engine and language data
 * are served from this app (public/ocr), not from a third party, and the image
 * and the recognised text are never sent anywhere or stored.
 * The engine is loaded only when someone uploads a photo or PDF.
 *
 * Passes run one at a time and stop as soon as the caller says the amounts are complete,
 * so a clear photo finishes quickly and only a hard photo pays for the extra passes.
 */

import { isPdf, openPdf } from "./pdf";

interface Raster { w: number; h: number; grey: Float32Array }

/**
 * Working widths (pixels) every photo is scaled to before reading: one size per reader, whatever the camera or file.
 * Chosen by testing 1600/2000/2400 (PaddleOCR) and 2000/2200/2400/2600 (Tesseract) on sharp, camera-style and degraded bills.
 */
const PADDLE_WIDTH = 1600;
const TESSERACT_WIDTH = 2200;

/**
 * Decode the photo and scale it to EXACTLY `width` pixels wide (small screenshots are enlarged, large camera
 * photos reduced), so every photo reaches the readers at the same working size. The background is filled
 * white first: a PNG with a transparent background would otherwise read as black.
 */
async function scaledCanvas(file: File, width: number): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    // A very large photo can run out of memory when decoded in full: let the browser decode it smaller.
    bmp = await createImageBitmap(file, { resizeWidth: width, resizeQuality: "high" });
  }
  const scale = width / bmp.width;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas;
}

/** The photo as grey values, for the Tesseract passes. */
async function loadGrey(file: File): Promise<Raster> {
  const canvas = await scaledCanvas(file, TESSERACT_WIDTH);
  const d = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data;
  const grey = new Float32Array(canvas.width * canvas.height);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) grey[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { w: canvas.width, h: canvas.height, grey };
}

function toCanvas(w: number, h: number, pixel: (i: number) => number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = pixel(i);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Plain contrast-stretched grey. Some photos read better this way than after thresholding. */
function plainCopy(r: Raster): HTMLCanvasElement {
  return toCanvas(r.w, r.h, (i) => Math.max(0, Math.min(255, (r.grey[i] - 128) * 1.25 + 128)));
}

/** Box blur by an integral image; also gives each pixel's neighbourhood mean in constant time. */
function boxMean(grey: Float32Array, w: number, h: number, r: number): Float32Array {
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += grey[y * w + x];
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = integral[y1 * (w + 1) + x1] - integral[y0 * (w + 1) + x1] - integral[y1 * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
      out[y * w + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/**
 * Local (adaptive) threshold: a pixel is ink when it is darker than its surroundings. It copes with
 * shadows, faded ink and coloured table backgrounds far better than one global contrast setting.
 */
function adaptiveCopy(r: Raster, C: number): HTMLCanvasElement {
  const mean = boxMean(r.grey, r.w, r.h, Math.max(12, Math.round(r.w / 90))); // window scales with the photo
  return toCanvas(r.w, r.h, (i) => (r.grey[i] < mean[i] - C ? 0 : 255));
}

/** Soften noise, then sharpen edges (unsharp mask), for blurred or grainy phone photos. */
function sharpened(r: Raster): Raster {
  const soft = boxMean(r.grey, r.w, r.h, 1); // 3x3 average removes speckle
  const wide = boxMean(soft, r.w, r.h, 3);
  const grey = new Float32Array(r.grey.length);
  for (let i = 0; i < grey.length; i++) grey[i] = Math.max(0, Math.min(255, soft[i] + 1.8 * (soft[i] - wide[i])));
  return { w: r.w, h: r.h, grey };
}

interface OcrWord { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }

/**
 * Rebuild text lines from word positions. Tesseract reads a bill's boxes as separate blocks, so a label and
 * its amount (different columns, same visual row) can end up on different lines. Grouping words by their
 * vertical position puts them back on one line, with a wide gap kept between cells.
 */
export function linesFromWords(words: OcrWord[]): string {
  const ws = words.filter((w) => w.text.trim() && w.confidence >= 15);
  if (ws.length === 0) return "";
  const hs = ws.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
  const h = hs[Math.floor(hs.length / 2)] || 10;
  const sorted = [...ws].sort((a, b) => a.bbox.y0 + a.bbox.y1 - (b.bbox.y0 + b.bbox.y1));
  const rows: { cy: number; words: OcrWord[] }[] = [];
  for (const w of sorted) {
    const cy = (w.bbox.y0 + w.bbox.y1) / 2;
    const row = rows[rows.length - 1];
    if (row && Math.abs(cy - row.cy) < h * 0.6) {
      row.words.push(w);
      row.cy = (row.cy * (row.words.length - 1) + cy) / row.words.length;
    } else rows.push({ cy, words: [w] });
  }
  return rows
    .map((r) => {
      r.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      let line = "";
      let prev: OcrWord | undefined;
      for (const w of r.words) {
        if (prev) line += " ".repeat(w.bbox.x0 - prev.bbox.x1 > h * 1.5 ? 4 : 1);
        line += w.text;
        prev = w;
      }
      return line;
    })
    .join("\n");
}

const abs = (p: string) => new URL(p, document.baseURI).href;

/** One reading: which copy of the photo, how tesseract should split the page, and how the text is built. */
interface Step { copy: "adaptive" | "plain" | "sharp"; psm: "6" | "11" }
// Cheapest and most useful first. "11" is sparse text, with lines rebuilt from word positions.
const STEPS: Step[] = [
  { copy: "adaptive", psm: "6" },
  { copy: "plain", psm: "6" },
  { copy: "plain", psm: "11" },
  { copy: "sharp", psm: "6" },
  { copy: "sharp", psm: "11" },
];

/**
 * Recognise the text of a bill photo. `onProgress` gets 0 to 1. After each pass `enough` sees all the
 * texts so far and can stop the reading early (the amounts are complete).
 */
/** The photo as a colour canvas for the PaddleOCR pass. */
const loadColor = (file: File) => scaledCanvas(file, PADDLE_WIDTH);

/**
 * Read the bill. Pass 1 is PaddleOCR (best on phone photos and screenshots); the Tesseract passes
 * follow only when the caller says the amounts are still incomplete, and they also serve as the
 * fallback when PaddleOCR cannot start (first use offline, very old browser).
 */
export async function readBillText(
  file: File,
  onProgress: (p: number) => void,
  enough: (texts: string[]) => boolean = () => false,
): Promise<string[]> {
  const texts: string[] = [];
  if (isPdf(file)) {
    // A PDF made by a computer carries its own text, which is exact: use it first. Only when that text is
    // missing or not enough (a scanned PDF) is the first page drawn as an image and read like a photo below.
    const pdf = await openPdf(file, abs("./ocr/pdf/pdf.worker.min.mjs"));
    try {
      if (pdf.text.trim()) {
        texts.push(pdf.text);
        if (enough(texts)) return texts;
      }
      file = await pdf.firstPageImage();
    } finally {
      await pdf.close();
    }
    onProgress(0.02);
  }
  // A. PaddleOCR. A failure here is not fatal: Tesseract takes over.
  try {
    const color = await loadColor(file);
    const t = await (await import("./paddle")).readPaddle(color, abs("./ocr/"), (p) => onProgress(p * 0.4));
    if (t.trim()) texts.push(t);
  } catch { /* fall through to Tesseract */ }
  onProgress(0.4);
  // The caller decides when one PaddleOCR reading is enough (it must already hold the past-months table
  // and the late-payment amounts); the Tesseract passes below never stop before two readings are in.
  if (texts.length >= 1 && enough(texts)) return texts;

  // B. Tesseract passes.
  const base = await loadGrey(file);
  const { createWorker } = await import("tesseract.js");
  let step = 0;
  const worker = await createWorker("eng", 1, {
    // Absolute URLs: the worker resolves relative paths against its own location.
    workerPath: abs("./ocr/worker.min.js"),
    corePath: abs("./ocr/core"),
    langPath: abs("./ocr/lang"),
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress(0.4 + 0.6 * Math.min(1, (step + m.progress) / STEPS.length));
    },
  });
  try {
    const copies = new Map<Step["copy"], HTMLCanvasElement>(); // each copy is built once, and only when needed
    const copyOf = (c: Step["copy"]) => {
      let v = copies.get(c);
      if (!v) {
        v = c === "adaptive" ? adaptiveCopy(base, 10) : c === "plain" ? plainCopy(base) : adaptiveCopy(sharpened(base), 12);
        copies.set(c, v);
      }
      return v;
    };
    let psm = "";
    for (; step < STEPS.length; step++) {
      const s = STEPS[step];
      if (s.psm !== psm) {
        // 6 = one uniform block of text, which suits a bill's table rows; 11 = sparse text.
        await worker.setParameters({ tessedit_pageseg_mode: s.psm as never, preserve_interword_spaces: "1" });
        psm = s.psm;
      }
      try {
        const { data } = await worker.recognize(copyOf(s.copy), {}, { blocks: true });
        texts.push(s.psm === "11" ? linesFromWords(((data as unknown as { words?: OcrWord[] }).words) ?? []) : data.text);
      } catch (err) {
        // An extra pass that fails (memory on an older phone, say) must not throw away what was already read.
        if (texts.length > 0) break;
        throw err;
      }
      if (texts.length >= 2 && enough(texts)) break;
    }
    return texts; // one text per pass; each is parsed on its own and the results are merged
  } finally {
    await worker.terminate();
  }
}
