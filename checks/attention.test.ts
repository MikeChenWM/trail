// One attention model (docs/design.md, "One attention model"): a record's time is read in one place,
// `attention` in packages/core/src/attention.ts, from one last activity against two thresholds. A threshold of
// time declared anywhere else fails here: it's either attention (use the one there is) or something else Trail
// times, named in design.md with what it's for.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { read, repo, sources, withoutComments } from "./files.ts";

/** The code, and the cloud's site (apps/site) where this checkout has it. */
const DIRS = ["packages/core/src", "packages/views/src", "apps/server/src", "apps/cli/src", "apps/web/src", "apps/desktop/src", "apps/site/src"].filter((d) =>
  existsSync(join(repo, d)),
);
const DECLARED = /\bconst ([A-Z][A-Z0-9_]*_(?:MINUTES|HOURS|DAYS))\s*=/g;

/** Every time threshold there is, where it's declared. Attention's are the first three. */
const THRESHOLDS: Record<string, string> = {
  QUIET_HOURS: "packages/core/src/attention.ts",
  REMIND_HOURS: "packages/core/src/attention.ts",
  NEWS_DAYS: "packages/core/src/attention.ts",
  LATELY_HOURS: "packages/core/src/attention.ts",
  SAME_ASK_HOURS: "packages/core/src/attention.ts",
  DECISIONS_DAYS: "packages/core/src/reading.ts",
  AGENT_STATS_DAYS: "packages/core/src/agentStats.ts",
  SAME_WRITE_MINUTES: "packages/core/src/index.ts",
  BRIEF_DAYS: "packages/core/src/index.ts",
  UPDATE_EVERY_HOURS: "packages/core/src/index.ts",
  UPDATE_AGAIN_HOURS: "packages/core/src/index.ts",
  LINK_MINUTES: "apps/server/src/signin.ts",
  DEVICE_CODE_MINUTES: "apps/server/src/signin.ts",
  OAUTH_MINUTES: "apps/server/src/signin.ts",
  LOCK_MINUTES: "apps/server/src/password.ts",
  LINKS_KEPT_DAYS: "apps/server/src/sweep.ts",
  LOOKS_KEPT_DAYS: "apps/server/src/sweep.ts",
  UPLOADS_KEPT_DAYS: "apps/server/src/store/results.ts",
  APP_LOOK_HOURS: "apps/cli/src/lib/update.ts",
  UPGRADE_SAID_HOURS: "apps/cli/src/lib/http.ts",
};

/** The server's data access: store.ts and the files of its areas. */
const STORE = ["apps/server/src/store.ts", ...sources("apps/server/src/store")];
/** What reads time on records: it asks `attention` (or what's built on it), never the clock against a number. */
const JUDGES = [
  ...STORE,
  "packages/core/src/index.ts",
  "packages/core/src/pieces.ts",
  "packages/core/src/agentWork.ts",
  "packages/core/src/agentStats.ts",
  "apps/cli/src/commands/queue.ts",
];
const OWN_ARITHMETIC = /\b(?:now|t|Date\.now\(\))\s*-\s*Date\.parse\(/g;

describe("time thresholds", () => {
  const found = DIRS.flatMap(sources).flatMap((file) => [...withoutComments(read(file)).matchAll(DECLARED)].map((m) => ({ name: m[1]!, file })));

  it("are the few there are, each declared once where it belongs", () => {
    expect(Object.fromEntries(found.map((f) => [f.name, f.file]))).toEqual(THRESHOLDS);
    expect(found).toHaveLength(Object.keys(THRESHOLDS).length);
  });

  it("are each named in design.md", () => {
    const design = read("docs/design.md");
    for (const name of Object.keys(THRESHOLDS)) expect(design, name).toContain(`\`${name}\``);
  });

  it("are read on records only through attention", () => {
    for (const file of JUDGES)
      expect(
        [...withoutComments(read(file)).matchAll(OWN_ARITHMETIC)].map((m) => m[0]),
        file,
      ).toEqual([]);
    const store = STORE.map(read).join("\n");
    // next, status, pieces, reminders and the pages' tag each go through it.
    for (const call of ["goneQuiet(", "goAhead(", "remindReason(", "pieceState(", "attention(", "lastActivity("]) expect(store, call).toContain(call);
    expect(read("packages/core/src/pieces.ts")).toContain("attention(");
    expect(read("packages/core/src/agentStats.ts")).toContain("attention(");
    expect(read("packages/views/src/App.tsx")).toContain("agentWork(");
  });
});
