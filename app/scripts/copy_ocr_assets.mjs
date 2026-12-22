// Copies the OCR engine into public/ocr so the app can read bills on the device
// with no network call to a third party (privacy) and offline after first use.
// Runs before `dev` and `build`. The copied files are large, so they are git-ignored.
import { cpSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const out = join(root, "public", "ocr");

const files = [
  [join(nm, "tesseract.js", "dist", "worker.min.js"), join(out, "worker.min.js")],
  // The engine picks the SIMD build when the device supports it, else the plain one.
  [join(nm, "tesseract.js-core", "tesseract-core-simd-lstm.wasm.js"), join(out, "core", "tesseract-core-simd-lstm.wasm.js")],
  [join(nm, "tesseract.js-core", "tesseract-core-lstm.wasm.js"), join(out, "core", "tesseract-core-lstm.wasm.js")],
  // English text model (best quality, integer weights, about 3 MB).
  [join(nm, "@tesseract.js-data", "eng", "4.0.0_best_int", "eng.traineddata.gz"), join(out, "lang", "eng.traineddata.gz")],
  // PaddleOCR (PP-OCRv4 mobile) models and the onnxruntime-web WebAssembly runtime that runs them.
  [join(nm, "@gutenye", "ocr-models", "assets", "ch_PP-OCRv4_det_infer.onnx"), join(out, "paddle", "det.onnx")],
  [join(nm, "@gutenye", "ocr-models", "assets", "ch_PP-OCRv4_rec_infer.onnx"), join(out, "paddle", "rec.onnx")],
  [join(nm, "@gutenye", "ocr-models", "assets", "ppocr_keys_v1.txt"), join(out, "paddle", "keys.txt")],
  [join(nm, "onnxruntime-web", "dist", "ort-wasm-simd.wasm"), join(out, "ort", "ort-wasm-simd.wasm")],
  [join(nm, "onnxruntime-web", "dist", "ort-wasm.wasm"), join(out, "ort", "ort-wasm.wasm")],
  // PDF reader worker (bills uploaded as a PDF). The reader itself is bundled by Vite.
  [join(nm, "pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs"), join(out, "pdf", "pdf.worker.min.mjs")],
];

for (const [from, to] of files) {
  if (!existsSync(from)) {
    console.error(`OCR asset missing: ${from}. Run "npm install" first.`);
    process.exit(1);
  }
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
}
console.log("OCR assets copied to public/ocr");
