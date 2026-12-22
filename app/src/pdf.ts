/**
 * Bills that arrive as a PDF (the IESCO e-bill, a "print to PDF" from the website, a scan).
 *
 * PRIVACY: same as ocr.ts. The PDF reader and its worker are served from this app (public/ocr/pdf),
 * loaded only when someone chooses a PDF, and the file is never sent anywhere.
 *
 * Two ways in, cheapest first:
 *  1. A PDF made by a computer has its text inside it. That text is exact, so it is read directly
 *     and no OCR is needed.
 *  2. A scanned PDF is only a picture. Its first page is drawn to an image and read like a photo.
 */

export const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/** Only the first pages are read: a bill is one or two pages, and a huge file must not freeze the phone. */
const MAX_TEXT_PAGES = 3;
/** Pixel width the first page is drawn at for OCR (the OCR step then scales it to its own working size). */
const RENDER_WIDTH = 2200;

/** The file could not be opened as a PDF (damaged, or password-protected). */
export class PdfOpenError extends Error {}

export interface PdfBill {
  /** The text layer, rebuilt into lines (empty for a scanned PDF). */
  text: string;
  /** The first page drawn as an image, for OCR. */
  firstPageImage: () => Promise<File>;
  close: () => Promise<void>;
}

interface TextItem { str: string; transform: number[]; width: number; height: number }

/** Rebuild lines from positioned text pieces: same row = same line, wide gap = a new table cell. */
export function linesFromItems(items: TextItem[]): string {
  const pieces = items
    .filter((i) => i.str.trim())
    // PDF y grows upward; flip it so rows read top to bottom.
    .map((i) => ({ s: i.str, x0: i.transform[4], x1: i.transform[4] + i.width, cy: -(i.transform[5] + i.height / 2), h: i.height || Math.abs(i.transform[3]) || 10 }));
  if (pieces.length === 0) return "";
  const hs = pieces.map((p) => p.h).sort((a, b) => a - b);
  const h = hs[Math.floor(hs.length / 2)] || 10;
  pieces.sort((a, b) => a.cy - b.cy);
  const rows: { cy: number; items: typeof pieces }[] = [];
  for (const p of pieces) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(p.cy - row.cy) < h * 0.6) {
      row.items.push(p);
      row.cy = (row.cy * (row.items.length - 1) + p.cy) / row.items.length;
    } else rows.push({ cy: p.cy, items: [p] });
  }
  return rows
    .map((r) => {
      r.items.sort((a, b) => a.x0 - b.x0);
      let line = "";
      let prev: (typeof pieces)[number] | undefined;
      for (const p of r.items) {
        if (prev) {
          const gap = p.x0 - prev.x1;
          line += gap > h * 1.5 ? "    " : gap > h * 0.15 || /\s$/.test(prev.s) || /^\s/.test(p.s) ? " " : "";
        }
        line += p.s.trim();
        prev = p;
      }
      return line;
    })
    .join("\n");
}

/** Open a PDF. `workerUrl` is the absolute URL of the app's copy of the PDF worker. Throws if the file cannot be opened (damaged, or password-protected). */
export async function openPdf(file: File, workerUrl: string): Promise<PdfBill> {
  // The legacy build runs on older phones and browsers too.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  } catch (err) {
    throw new PdfOpenError(err instanceof Error ? err.message : "pdf");
  }

  const pages: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, MAX_TEXT_PAGES); n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push(linesFromItems(content.items.filter((i): i is typeof i & TextItem => "str" in i) as TextItem[]));
    page.cleanup();
  }

  return {
    text: pages.filter(Boolean).join("\n"),
    firstPageImage: async () => {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: RENDER_WIDTH / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("render"))), "image/png"));
      page.cleanup();
      return new File([blob], "bill-page-1.png", { type: "image/png" });
    },
    close: () => doc.destroy(),
  };
}
