// What the pages' policy (apps/server/src/pageHeaders.ts) would refuse in a page, found before a browser does:
// the build asks this of every page it wrote, and checks/headers.test.ts of the pages as they're written here.
import { createHash } from "node:crypto";
import { INLINE_SCRIPTS } from "../server/src/pageHeaders";

/** The name the policy knows an inline script by. */
export const scriptHash = (body: string) => `sha256-${createHash("sha256").update(body).digest("base64")}`;

/** The scripts written into a page that a browser would run: not data for search engines, not a file's. */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/.test(attrs!) && !/\btype="application\/ld\+json"/.test(attrs!))
    .map(([, , body]) => body!);
}

/** What in a page the policy would refuse: a script written into it that isn't named there, a handler, a javascript: link. */
export function unruly(html: string): string[] {
  const wrong: string[] = [];
  for (const body of inlineScripts(html)) {
    const hash = scriptHash(body);
    if (!INLINE_SCRIPTS.includes(hash)) wrong.push(`an inline script (${hash})`);
  }
  for (const [tag] of html.matchAll(/<[a-z][^<>]*\son[a-z]+\s*=[^<>]*>/gi)) wrong.push(`a handler in ${tag.slice(0, 60)}`);
  if (/(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(html)) wrong.push("a javascript: address");
  return wrong;
}
