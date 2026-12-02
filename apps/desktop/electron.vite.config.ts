import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { resolve } from "node:path";
import { pdfData } from "@trail/views/vite";

export default defineConfig({
  main: {
    // A signed build updates itself (src/main/updates.ts); scripts/package.mjs says which this is.
    define: { TRAIL_UPDATES: JSON.stringify(process.env.TRAIL_UPDATES === "1") },
  },
  preload: {
    // Sandboxed preloads must be CommonJS.
    build: { rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } },
  },
  renderer: {
    plugins: [react(), pdfData()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, "src/renderer/index.html"),
        },
      },
    },
  },
});
