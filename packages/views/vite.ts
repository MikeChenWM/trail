// What pdf.js reads for some PDFs (fonts a PDF names but doesn't carry, character maps for Chinese,
// Japanese and Korean text, image decoders), written next to the build's assets folder, where
// src/pdf.ts looks for them. The web and desktop builds both add this.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"];
/** Licences stay in the package; PDFs' own scripts are never run, so their engine isn't shipped. */
const skip = (name: string) => name.startsWith("LICENSE") || name.startsWith("quickjs");

type Emit = { emitFile(file: { type: "asset"; fileName: string; source: Uint8Array }): string };

export function pdfData() {
  return {
    name: "trail-pdf-data",
    apply: "build" as const,
    generateBundle(this: Emit) {
      for (const folder of FOLDERS)
        for (const name of readdirSync(join(root, folder)).filter((n) => !skip(n)))
          this.emitFile({ type: "asset", fileName: `${folder}/${name}`, source: readFileSync(join(root, folder, name)) });
    },
  };
}
