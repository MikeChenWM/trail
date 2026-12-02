// Before the cloud goes out (wrangler runs this for `deploy --env production`): its Terms and Privacy
// Policy must be built, and must name who runs it. A fact still missing in apps/site/legal.ts is a
// marked gap in the built page (data-gap), and then nothing is deployed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const LEGAL_PAGES = ["terms.html", "privacy.html"];

/** What's wrong with the legal pages built into the folder `dist`, or nothing. */
export function legalProblems(dist) {
  return LEGAL_PAGES.flatMap((page) => {
    const path = join(dist, page);
    if (!existsSync(path)) return [`${page} isn't built: run pnpm build:pages`];
    const gaps = [...new Set([...readFileSync(path, "utf8").matchAll(/data-gap="(\w+)"/g)].map((m) => m[1]))];
    return gaps.length ? [`${page} still lacks ${gaps.join(", ")}: fill them in apps/site/legal.ts, then build again`] : [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = legalProblems(process.argv[2] ?? fileURLToPath(new URL("../../web/dist/", import.meta.url)));
  if (problems.length) {
    console.error(`Not deploying: the cloud's legal pages aren't ready.\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
}
