// The build step every set of pages ends with, the app's (vite.config.ts) and any written into the same folder after it.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { assetsHeadersFile } from "../server/src/pageHeaders";
import { unruly } from "./pagePolicy";

/**
 * The headers the cloud's assets send with every page (_headers, from the one place the server's are written:
 * apps/server/src/pageHeaders.ts). Their policy runs no script written into a page but the ones it names by hash,
 * so a built page with any other, or with a handler in an attribute, stops the build here instead of breaking
 * in someone's browser. Last, once every page is written.
 */
export function pageHeadersFile(): Plugin {
  const pagesIn = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
      f.isDirectory() ? pagesIn(join(dir, f.name)) : f.name.endsWith(".html") ? [join(dir, f.name)] : [],
    );
  return {
    name: "trail-page-headers",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      handler({ dir }) {
        for (const file of pagesIn(dir!)) {
          const wrong = unruly(readFileSync(file, "utf8"));
          if (wrong.length) throw new Error(`page headers: ${file} has what the pages' policy won't run: ${wrong.join(", ")}`);
        }
        writeFileSync(join(dir!, "_headers"), assetsHeadersFile());
      },
    },
  };
}
