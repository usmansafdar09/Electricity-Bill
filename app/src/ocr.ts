/**
 * On-device bill reading (OCR).
 *
 * PRIVACY: the photo is read in the browser. The OCR engine and language data
 * are served from this app (public/ocr), not from a third party, and the image
 * and the recognised text are never sent anywhere or stored.
 * The engine is loaded only when someone uploads a photo.
 */

/** Scale the photo to a width OCR reads well, and convert to grey. */
async function prepare(file: File): Promise<HTMLCanvasElement[]> {
  const bmp = await createImageBitmap(file);
  // Small screenshots are enlarged; huge camera photos are reduced (speed, memory).
  const target = Math.min(2600, Math.max(2200, bmp.width));
  const scale = target / bmp.width;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  // Grey, then a local (adaptive) threshold: it copes with shadows, faded ink and
  // coloured table backgrounds far better than one global contrast setting.
  // Second copy: plain contrast-stretched grey. Some photos read better this way, so both are tried.
  const plain = document.createElement("canvas");
  plain.width = canvas.width; plain.height = canvas.height;
  const pctx = plain.getContext("2d")!;
  pctx.drawImage(canvas, 0, 0);
  const pimg = pctx.getImageData(0, 0, plain.width, plain.height);
  for (let i = 0; i < pimg.data.length; i += 4) {
    const g = 0.299 * pimg.data[i] + 0.587 * pimg.data[i + 1] + 0.114 * pimg.data[i + 2];
    pimg.data[i] = pimg.data[i + 1] = pimg.data[i + 2] = Math.max(0, Math.min(255, (g - 128) * 1.25 + 128));
  }
  pctx.putImageData(pimg, 0, 0);

  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const w = canvas.width, h = canvas.height;
  const grey = new Float32Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) grey[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  // Integral image gives each pixel's neighbourhood mean in constant time.
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += grey[y * w + x];
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
    }
  }
  const r = Math.max(12, Math.round(w / 90)); // window radius scales with the photo
  const C = 10; // how much darker than its surroundings a pixel must be to count as ink
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = integral[y1 * (w + 1) + x1] - integral[y0 * (w + 1) + x1] - integral[y1 * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const v = grey[y * w + x] < mean - C ? 0 : 255;
      const k = (y * w + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = v;
    }
  }
  ctx.putImageData(img, 0, 0);
  return [canvas, plain];
}

const abs = (p: string) => new URL(p, document.baseURI).href;

/** Recognise the text of a bill photo. `onProgress` gets 0 to 1. */
export async function readBillText(file: File, onProgress: (p: number) => void): Promise<string[]> {
  const canvases = await prepare(file);
  const { createWorker } = await import("tesseract.js");
  let pass = 0;
  const worker = await createWorker("eng", 1, {
    // Absolute URLs: the worker resolves relative paths against its own location.
    workerPath: abs("./ocr/worker.min.js"),
    corePath: abs("./ocr/core"),
    langPath: abs("./ocr/lang"),
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress((pass + m.progress) / canvases.length);
    },
  });
  try {
    // Mode 6 = one uniform block of text, which suits a bill's table rows.
    await worker.setParameters({ tessedit_pageseg_mode: "6" as never, preserve_interword_spaces: "1" });
    const texts: string[] = [];
    for (; pass < canvases.length; pass++) {
      const { data } = await worker.recognize(canvases[pass]);
      texts.push(data.text);
    }
    return texts; // one text per pass; each is parsed on its own and the results are merged
  } finally {
    await worker.terminate();
  }
}
