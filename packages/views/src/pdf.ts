// A PDF is drawn page by page with pdf.js, so it reads the same on every device: a phone's browser
// shows only the first page of one in a frame, and desktops differ in their viewers. pdf.js loads the
// first time a PDF is opened, never with the page.
import type { PDFDocumentProxy, PDFWorker } from "pdfjs-dist";

export type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
export type Pdfjs = typeof import("pdfjs-dist");

/** At most this many pages are drawn; a longer PDF says so at the end. */
export const MAX_PAGES = 500;
/** A drawn page holds at most this many pixels, so a large page can't run a phone out of memory. */
const MAX_PIXELS = 8_000_000;

let loading: Promise<{ pdfjs: Pdfjs; worker: PDFWorker; data: string }> | null = null;

/** One pdf.js and one worker for every PDF: starting a worker compiles its 1.2 MB script again. */
export function pdfjs() {
  loading ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    // The fonts, character maps and decoders some PDFs need sit next to the worker's folder (vite.ts).
    const data = new URL("../", new URL(worker.default, location.href)).href;
    return { pdfjs, worker: new pdfjs.PDFWorker(), data };
  });
  loading.catch(() => (loading = null));
  return loading;
}

export async function openPdf(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  const { pdfjs: lib, worker, data } = await pdfjs();
  return lib.getDocument({
    worker,
    data: new Uint8Array(bytes),
    cMapUrl: `${data}cmaps/`,
    standardFontDataUrl: `${data}standard_fonts/`,
    wasmUrl: `${data}wasm/`,
    iccUrl: `${data}iccs/`,
  }).promise;
}

/** How many device pixels a page is drawn with per CSS pixel: sharp on the screen, within memory. */
export function pixelRatio(cssWidth: number, cssHeight: number, deviceRatio: number): number {
  const area = cssWidth * cssHeight;
  if (area <= 0) return 1;
  return Math.max(0.5, Math.min(deviceRatio, Math.sqrt(MAX_PIXELS / area)));
}
