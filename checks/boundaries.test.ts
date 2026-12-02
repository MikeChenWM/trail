// Which package may use what (AGENTS.md, "Layout"). An import that isn't listed here fails: put the code
// where it belongs, and widen a package's list only when the layout itself changes.
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";
import { lineAt, read, repo, sources, withoutComments } from "./files.ts";

const NODE = /^node:/;
type Rule = { allow: (string | RegExp)[]; forbid?: RegExp; why: string };

const RULES: Record<string, Rule> = {
  "packages/core/src": {
    allow: ["zod"],
    forbid: /\b(process|window|document|localStorage|sessionStorage|console)\.[a-z]/g,
    why: "core runs everywhere and only decides: no Node, no page, no environment",
  },
  "packages/views/src": {
    allow: ["@trail/core", "react", "@fontsource-variable/inter", /^mdast/, /^micromark/, "qrcode-generator", "lucide-react", "pdfjs-dist"],
    forbid: /\bfetch\(|\bprocess\./g,
    why: "pages are shared by web and desktop: they reach the server only through the host's transport (page.ts, api.ts)",
  },
  "apps/web/src": { allow: ["@trail/core", /^@trail\/views/, /^react/], why: "a shell around views" },
  // The cloud's site (apps/site), where this checkout has it: the landing's one script, its own styles and nothing of the app.
  ...(existsSync(join(repo, "apps/site/src")) ? { "apps/site/src": { allow: [], why: "the landing loads none of the app" } } : {}),
  "apps/desktop/src/renderer": {
    allow: ["@trail/core", /^@trail\/views/, /^react/, "apps/desktop/src/preload"],
    forbid: /\bfetch\(|\bprocess\./g,
    why: "the person's token stays in the main process: pages ask it over IPC",
  },
  "apps/desktop/src/preload": { allow: ["electron", "@trail/core", /^@trail\/views/], why: "the bridge between the two" },
  "apps/desktop/src/main": {
    allow: [NODE, "electron", "electron-updater", "@trail/core", /^@trail\/views/, "apps/desktop/src/preload", "apps/cli/src"],
    why: "the Node side",
  },
  "apps/cli/src": { allow: [NODE, "@trail/core"], why: "installs with nothing but Node" },
  "apps/server/src": { allow: [NODE, "@trail/core", "zod", /^hono/, /^@hono\//, "apps/cli/src"], why: "one app for Node and Workers" },
};

/** Files of one app that another may use: what a machine's CLI config and tools look like, moving a workspace, and each language's names for things. */
const SHARED = new Set(["apps/cli/src/config.mjs", "apps/cli/src/agentRules", "apps/cli/src/localSkills", "apps/cli/src/lib/move", "apps/cli/src/catalogs"]);
/** Only the Node entry may use Node: the rest of the server also runs on Workers. */
const NODE_ENTRY = new Set(["main.ts", "admin.ts", "db.ts", "migrate.ts"].map((f) => `apps/server/src/${f}`));

const IMPORT = /^import\s*["']([^"']+)["']|^(?:import|export)\s[^"'`;]*?\sfrom\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm;
const imports = (src: string) => [...src.matchAll(IMPORT)].map((m) => ({ from: (m[1] ?? m[2] ?? m[3])!, at: m.index }));

describe.each(Object.entries(RULES))("%s", (dir, rule) => {
  it.each(sources(dir).map((f) => [f]))("%s", (file) => {
    const src = withoutComments(read(file));
    const bad: string[] = [];
    for (const { from, at } of imports(src)) {
      const target = from.startsWith(".") ? normalize(join(dirname(file), from)) : from;
      if (from.startsWith(".") && target.startsWith(`${dir}/`)) continue;
      const allowed = rule.allow.some((a) => (typeof a === "string" ? target === a || target.startsWith(`${a}/`) : a.test(target)));
      const borrowed = target.startsWith("apps/cli/src/") && !SHARED.has(target);
      const node = NODE.test(target) && dir === "apps/server/src" && !NODE_ENTRY.has(file);
      if (!allowed || borrowed || node) bad.push(`${file}:${lineAt(src, at)} imports ${from}`);
    }
    for (const m of rule.forbid ? src.matchAll(rule.forbid) : []) bad.push(`${file}:${lineAt(src, m.index)} uses ${m[0]}`);
    expect(bad, rule.why).toEqual([]);
  });
});

describe("whether a move is allowed is decided in core", () => {
  const callers = (name: string) =>
    Object.keys(RULES)
      .flatMap(sources)
      .filter((f) => !f.startsWith("packages/core/") && new RegExp(`\\b${name}\\(`).test(withoutComments(read(f))));
  it("only the server asks it", () => {
    expect(callers("planMove")).toEqual(["apps/server/src/routes/items.ts"]);
    expect(callers("availableMoves")).toEqual(["apps/server/src/store/records.ts"]);
  });
});
