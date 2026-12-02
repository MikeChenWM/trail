import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { pdfData } from "@trail/views/vite";
import { pageHeadersFile } from "./pageHeadersPlugin";

/** The app, at every address that isn't a page of a site built into the same folder after it. */
export default defineConfig({
  plugins: [react(), pdfData(), pageHeadersFile()],
  build: { rollupOptions: { input: { main: fileURLToPath(new URL("index.html", import.meta.url)) } } },
  server: { port: 5173, proxy: { "/api": "http://localhost:8789" } },
});
