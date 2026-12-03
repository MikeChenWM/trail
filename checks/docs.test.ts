// The documents agents and people start from, held to the code: what they name exists, and they stay
// short enough to be read. When a check fails, fix the document (or the code), never the check.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ledgerSkill, RULES, RULES_LINE, skillsBlock } from "../apps/cli/src/agentRules.ts";
import { GUIDE } from "../apps/cli/src/guide.ts";
import { ARGS, COMMANDS, HELP } from "../apps/cli/src/cli.ts";
import { lineAt, read, repo, sources, withoutComments } from "./files.ts";

const DOCS = [
  "AGENTS.md",
  "README.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "LICENSE.md",
  "TRADEMARK.md",
  "docs/design.md",
  "docs/glossary.md",
  "docs/self-host.md",
  "docs/releasing.md",
  ".github/pull_request_template.md",
];
/**
 * The docs' own pages (apps/site/docs, served at /docs), where this checkout has the cloud's site: they name commands
 * as the documents do; their links are the site's addresses, held in its own checks.
 */
const SITE = existsSync(join(repo, "apps/site/docs"))
  ? readdirSync(join(repo, "apps/site/docs"), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".md"))
      .map((f) => `apps/site/docs/${f}`)
  : [];
/** The skills that come with Trail: agents run what they say, as they run the guide. */
const SKILLS = ["skills/trail-project/SKILL.md", "skills/trail-result/SKILL.md", "skills/trail-skill/SKILL.md"];
const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean);
const names = new Set(tracked.map((f) => basename(f)));
const json = (path: string) => JSON.parse(read(path)) as { name?: string; scripts?: Record<string, string> };

/** Everything in a document written as code or as a link: `inline`, fenced lines, [text](target). */
function marked(doc: string) {
  const found: { at: string; code: string; link: boolean }[] = [];
  let fenced = false;
  read(doc)
    .split("\n")
    .forEach((line, i) => {
      const at = `${doc}:${i + 1}`;
      if (/^\s*```/.test(line)) fenced = !fenced;
      else if (fenced) found.push({ at, code: line.replace(/\s+#.*$/, "").trim(), link: false });
      else {
        for (const m of line.matchAll(/`([^`]+)`/g)) found.push({ at, code: m[1]!, link: false });
        for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) found.push({ at, code: m[1]!, link: true });
      }
    });
  return found;
}

describe("CLAUDE.md", () => {
  it("is a link to AGENTS.md, so there is one copy of the rules", () => {
    expect(lstatSync(join(repo, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(repo, "CLAUDE.md"))).toBe("AGENTS.md");
  });
});

describe("what a document names exists", () => {
  /** Files that live outside this repo, or that someone else writes. */
  const ELSEWHERE = new Set(["SKILL.md", "report.md", "config.json"]);
  const anchors = (doc: string) =>
    new Set(
      [...read(doc).matchAll(/^#+ (.+)$/gm)].map((m) =>
        m[1]!
          .toLowerCase()
          .replace(/[^\w\s-]/g, "")
          .trim()
          .replace(/\s/g, "-"),
      ),
    );

  it.each(DOCS)("files, folders and links in %s", (doc) => {
    const missing: string[] = [];
    for (const { at, code, link } of marked(doc)) {
      if (link) {
        if (/^[a-z]+:/.test(code)) continue;
        const [path = "", anchor] = code.split("#");
        const target = path ? join(dirname(doc), path) : doc;
        if (!existsSync(join(repo, target))) missing.push(`${at} ${code}`);
        else if (anchor && !anchors(target).has(anchor)) missing.push(`${at} ${code} (no such heading)`);
        continue;
      }
      for (const word of code.split(/\s+/)) {
        if (/[<~*{]/.test(word)) continue;
        if (/^(packages|apps|docs|deploy|checks|scripts)\/[\w./-]+$/.test(word)) {
          // The cloud's site is named where it's decided, and isn't in the public repository (design.md, Releases).
          if (!existsSync(join(repo, word)) && !(word.startsWith("apps/site") && !SITE.length)) missing.push(`${at} ${word}`);
        } else if (/^[\w.-]+\.(tsx?|mjs|cjs|css|json|sh|md|toml)$/.test(word) && !names.has(word) && !ELSEWHERE.has(word)) {
          missing.push(`${at} ${word}`);
        }
      }
    }
    expect(missing, "Named in the document, not in the repo").toEqual([]);
  });

  it.each(DOCS)("pnpm scripts in %s", (doc) => {
    const manifests = tracked.filter((f) => basename(f) === "package.json").map(json);
    const missing: string[] = [];
    for (const { at, code } of marked(doc)) {
      for (const m of code.matchAll(/\bpnpm (?:--filter (@trail\/\w+) )?(?:run )?([\w:]+)/g)) {
        const manifest = manifests.find((p) => p.name === (m[1] ?? "trail"));
        if (!["install", "exec"].includes(m[2]!) && !manifest?.scripts?.[m[2]!]) missing.push(`${at} ${m[0]}`);
      }
    }
    expect(missing, "No such script in that package.json").toEqual([]);
  });
});

describe("the CLI's words match the CLI", () => {
  const help = HELP.slice(0, HELP.indexOf("\n\nAI agents:"));
  const commands = new Set([...COMMANDS.flatMap((s) => s.rows).flatMap((r) => (typeof r === "string" ? [] : [r.name])), "version", "help"]);
  /** What each command with subcommands takes after it, read off help: `trail skills add`, `trail agent stop`. */
  const subs = new Map<string, Set<string>>();
  for (const m of help.matchAll(/^ {2}trail ([\w-]+) ((?:[a-z][\w-]*\|?)+)(?= |$)/gm))
    for (const sub of m[2]!.split("|")) subs.set(m[1]!, new Set([...(subs.get(m[1]!) ?? []), sub]));
  const flags = new Set(Object.keys(ARGS.options));
  /** What agents and people are told to run: the guide, the rules in their tools, help, and the documents. */
  const told: [string, string][] = [
    ["the agent guide", GUIDE],
    ["the rules in agent tools", RULES],
    ["the skill for agents that read skills", ledgerSkill()],
    ["trail help", help],
    ...SKILLS.map((f): [string, string] => [
      f,
      marked(f)
        .filter((m) => !m.link)
        .map((m) => `\`${m.code}\``)
        .join("\n"),
    ]),
    ...[...DOCS, ...SITE].map((d): [string, string] => [
      d,
      marked(d)
        .filter((m) => !m.link)
        .map((m) => `\`${m.code}\``)
        .join("\n"),
    ]),
  ];

  it("finds what it compares", () => {
    expect(commands.size).toBeGreaterThan(25);
    expect(flags.size).toBeGreaterThan(25);
  });
  it.each(told)("commands in %s", (_, text) => {
    const unknown = [...text.matchAll(/(?:^\s*|`)trail ([a-z][\w-]*)/gm)].map((m) => m[1]!).filter((c) => !commands.has(c));
    expect([...new Set(unknown)], "Not a trail command").toEqual([]);
  });
  it.each(told)("flags in %s", (_, text) => {
    const unknown = [...text.matchAll(/(?:^\s*|`)trail [^`\n]*/gm)]
      .flatMap((m) => [...m[0].matchAll(/ \[?--([a-z][\w-]*)/g)].map((f) => f[1]!))
      .filter((f) => !flags.has(f) && f !== "help");
    expect([...new Set(unknown)], "Not a flag the CLI takes").toEqual([]);
  });
  it("every command is in trail help", () => {
    const hidden = [...commands].filter((c) => c !== "version" && c !== "help" && !new RegExp(`\\btrail ${c}\\b`).test(help));
    expect(hidden).toEqual([]);
  });
  it.each(told)("subcommands in %s", (_, text) => {
    // Only the commands whose every use names one: skills, agent, outbox, workspace, project.
    const strict = ["skills", "agent", "workspace", "project"];
    const unknown = [...text.matchAll(/(?:^\s*|`)trail ([a-z][\w-]*) ([a-z][\w-]*)/gm)]
      .filter((m) => strict.includes(m[1]!) && !subs.get(m[1]!)?.has(m[2]!))
      .map((m) => `${m[1]} ${m[2]}`);
    expect([...new Set(unknown)], "Not a subcommand trail help names").toEqual([]);
  });
});

describe("the line for a tool without a rules file", () => {
  // One wording: what trail doctor and trail rules print (RULES_LINE), quoted whole where the documents give it.
  it.each(["README.md", ...SITE.filter((d) => d.endsWith("/getting-started.md"))])("is RULES_LINE in %s", (doc) => {
    const blocks = [...read(doc).matchAll(/^```markdown\n([\s\S]*?)\n```$/gm)].map((m) => m[1]!.trim());
    const given = blocks.filter((b) => b.includes("trail skill"));
    expect(given.length, "a ```markdown block with the line").toBeGreaterThan(0);
    for (const b of given) expect(b).toBe(RULES_LINE);
  });
});

describe("README's approval example", () => {
  // The lines Trail's handoff message is made of (apps/cli/src/lib/record.ts), as they print with their blanks filled.
  const record = read("apps/cli/src/lib/record.ts");
  const lines = [
    '{key} "{title}" needs your approval at "{stage}" ({project}).',
    'Approve: it goes to "{next}". Send back: say what\'s wrong, it goes back to "{back}" and I work from that.',
  ];
  it.each(lines)("prints as trail does: %s", (line) => {
    expect(record).toContain(line.replace(/'/g, "\\'"));
    const pattern = new RegExp(line.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, ".+?"));
    expect(read("README.md")).toMatch(pattern);
  });
});

describe("the desktop app's download", () => {
  it("is named in the docs as the build names it", () => {
    const dmg = /"dmg":\s*\{[^}]*"artifactName":\s*"([^"]+)"/.exec(read("apps/desktop/package.json"))?.[1];
    expect(dmg).toBeTruthy();
    const named = dmg!.replace("${arch}", "<arch>").replace(".${ext}", ".dmg");
    for (const doc of DOCS) for (const m of read(doc).matchAll(/trail-[\w<>.-]*\.dmg/g)) expect(m[0], doc).toBe(named);
  });
});

describe("CHANGELOG.md", () => {
  // What is on main and in no version yet comes first, then each version with its day, newest first,
  // as releasing.md puts them there.
  const heads = [...read("CHANGELOG.md").matchAll(/^## (.+)$/gm)].map((m) => m[1]!);

  it("starts with Unreleased, then each version with its day, newest first", () => {
    expect(heads[0]).toBe("Unreleased");
    const versions = heads.slice(1).map((h) => /^(\d+\.\d+\.\d+(?:-preview\.(\d+))?) \((\d{4}-\d{2}-\d{2})\)$/.exec(h));
    expect(versions.every(Boolean), heads.join(" / ")).toBe(true);
    const days = versions.map((v) => v![3]!);
    expect(days).toEqual([...days].sort().reverse());
    expect(new Set(versions.map((v) => v![1])).size).toBe(versions.length);
  });

  it("is what each release adds to, as releasing.md says", () => {
    expect(read("docs/releasing.md")).toContain("first adds its version to [CHANGELOG.md](../CHANGELOG.md)");
  });
});

describe("self-host.md", () => {
  /**
   * Read by the server, set by nobody who runs it: the image sets the first two, smoke the Google ones,
   * and TRAIL_LANDING is the hosted cloud's own (wrangler.toml), read on Node only to try the page.
   */
  // TRAIL_TOKEN_HASH: the Trail app's sign-in to its own server on this computer (admin.ts, local-person).
  const INTERNAL = new Set([
    "TRAIL_WEB_DIR",
    "TRAIL_MIGRATIONS",
    "GOOGLE_AUTH_URL",
    "GOOGLE_TOKEN_URL",
    "GOOGLE_USERINFO_URL",
    "TRAIL_LANDING",
    "TRAIL_TOKEN_HASH",
  ]);
  const used = new Set(sources("apps/server/src").flatMap((f) => [...withoutComments(read(f)).matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1]!)));
  const listed = new Set([...read("docs/self-host.md").matchAll(/^\|(.+?)\|/gm)].flatMap((m) => [...m[1]!.matchAll(/`([A-Z_]+)`/g)].map((v) => v[1]!)));

  it("lists every setting the server reads", () => {
    expect([...used].filter((v) => !listed.has(v) && !INTERNAL.has(v))).toEqual([]);
  });
  it("lists no setting the server doesn't read", () => {
    expect([...listed].filter((v) => !used.has(v))).toEqual([]);
  });
});

describe("how it reads", () => {
  // Agents read these at the start of every task, so each line costs all of them. At the limit, cut
  // something; raise it only when the maintainer says so.
  it.each([
    ["AGENTS.md", read("AGENTS.md"), 8_300],
    ["the agent guide (guide.ts)", GUIDE, 6_300],
    ["the rules in agent tools (agentRules.ts)", RULES, 800],
    ["when we start, in agent tools (agentRules.ts)", skillsBlock([]), 300],
  ] as const)("%s stays short", (_, text, limit) => {
    expect(text.length).toBeLessThanOrEqual(limit);
  });

  it("the guide says errors carry a stable code (design.md, The agent interface)", () => expect(GUIDE).toContain("error[<code>]"));
  // An agent that reviewed and researched for a day recorded nothing: "more than a few steps or that makes
  // something" read as being about code. What starts a record is being handed work, said before the work.
  it.each([
    ["the agent guide", GUIDE],
    ["the rules in agent tools", RULES],
    ["the line for a tool without a rules file", RULES_LINE],
  ])("%s says to record what a person hands over before starting it, whatever kind of work", (_, text) => {
    expect(text).toMatch(/[Bb]efore (you start|starting) /);
    expect(text).toContain("quick question");
    expect(text).not.toContain("more than a few steps");
  });
  // The person confirms the result, not the agent's reading of what they asked: an agent starts what it's
  // handed, asks first only where a wrong start can't be taken back, and checks its own work.
  it.each([
    ["the agent guide", GUIDE],
    ["the rules in agent tools", RULES],
  ])("%s says to start, to ask first only where it matters, and to check its own work", (_, text) => {
    expect(text).toMatch(/(and|Then) start[.;]/);
    expect(text).toMatch(/[Aa]sk first only what can't be undone, costs money, reaches others,? or you can't tell/);
    expect(text).not.toMatch(/Tell (them|me) th[eo]se|ask and wait|[Uu]nsure, ask first/);
    expect(text).toMatch(/Check each "Done when" yourself|Check your own work, with evidence/);
  });
  it("the guide says what a record's body holds, as the agent's summary to read later", () => {
    expect(GUIDE).toContain("Asked: … Done when: … Approval: …");
    expect(GUIDE).toContain("your summary, read later");
  });
  // The maintainer (2026-11-29): an agent's prompts and reports should carry the information points themselves; they
  // don't want to open Trail to understand them ("we're agent first"). A record's key is a reference, never its name.
  it.each([
    ["the agent guide", GUIDE],
    ["the trail-result skill", read("skills/trail-result/SKILL.md")],
  ])("%s says to name work by what it is and how it stands, a key only beside that, never Trail instead", (_, text) => {
    expect(text).toMatch(/what (the|its) work is/);
    expect(text).toMatch(/how it stands/);
    expect(text).toMatch(/key only beside/);
    expect(text).toMatch(/not Trail|instead of telling|never a link/i);
  });
  it("the guide puts what's made on the way before asking for approval", () => {
    expect(GUIDE.indexOf("what you make on the way")).toBeGreaterThan(0);
    expect(GUIDE.indexOf("what you make on the way")).toBeLessThan(GUIDE.indexOf("the receipt has a message for your person"));
  });

  it.each([...DOCS, ...SKILLS, ...SITE])("no em dashes in %s", (doc) => {
    const src = read(doc);
    expect(
      [...src.matchAll(/—/g)].map((m) => `${doc}:${lineAt(src, m.index)}`),
      "Use a period, comma, colon or parentheses",
    ).toEqual([]);
  });

  it("the repo is in English, but for the translations", () => {
    const bad = tracked
      // Translations are the one place for other languages' words, and the landing's casts, someone's own words
      // in their language (checks/locales.test.ts and apps/site/checks/locales.test.ts hold them), and the docs'
      // pages in another language (apps/site/docs/<tag>/, held by apps/site/checks/site.test.ts).
      .filter(
        (f) =>
          /\.(tsx?|mjs|cjs|css|html|json|md|sql|toml|ya?ml)$/.test(f) &&
          !/\.test\.tsx?$|pnpm-lock|(^|\/)locales\/[^/]+\.json$|^apps\/site\/(?:casts|scenes)\/[\w-]+\.json$|^apps\/site\/docs\/[a-z]{2}-[A-Z]{2}\/[\w-]+\.(?:md|json)$/.test(
            f,
          ),
      )
      .filter((f) => existsSync(join(repo, f)))
      .flatMap((f) =>
        read(f)
          .split("\n")
          .flatMap((l, i) => (/[぀-ヿ㐀-鿿가-힯]/.test(l) ? [`${f}:${i + 1}`] : [])),
      );
    expect(bad).toEqual([]);
  });
});
