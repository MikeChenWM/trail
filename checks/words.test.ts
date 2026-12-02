// What people decide on is an approval: nothing Trail says, sends or stores calls it a gate (关口) or its
// answers pass and fail, in words people read, in the API, in stored values or in the code's own names. It
// was a clean break (docs/design.md, The agent interface). The landing is the site's own (apps/site), and changes on its own.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ledgerSkill, RULES } from "../apps/cli/src/agentRules.ts";
import { HELP } from "../apps/cli/src/cli.ts";
import { GUIDE } from "../apps/cli/src/guide.ts";
import { lineAt, read, repo, sources, styles, withoutComments } from "./files.ts";

/** The old word, in English (a word of its own) or Chinese. */
const OLD = /\bgates?\b|关口|關口/gi;

/**
 * The text of every string in a source file (quotes, template literals and their parts), with where each
 * starts. Comments are blanked first; a regular expression literal is skipped where it can start.
 */
export function strings(src: string): { text: string; at: number }[] {
  const code = withoutComments(src);
  const out: { text: string; at: number }[] = [];
  /** Inside a template literal's ${…}: how deep in braces, one entry per template still open. */
  const open: number[] = [];
  let last = "";
  let i = 0;
  const template = (from: number) => {
    // From just after ` or }, to the closing ` or ${.
    let j = from;
    let text = "";
    while (j < code.length && code[j] !== "`" && !(code[j] === "$" && code[j + 1] === "{")) {
      if (code[j] === "\\") text += code[j++];
      text += code[j++];
    }
    out.push({ text, at: from });
    if (code[j] === "`") return j + 1;
    open.push(0);
    return j + 2;
  };
  while (i < code.length) {
    const c = code[i]!;
    if (c === '"' || c === "'") {
      let j = i + 1;
      let text = "";
      while (j < code.length && code[j] !== c && code[j] !== "\n") {
        if (code[j] === "\\") text += code[j++];
        text += code[j++];
      }
      out.push({ text, at: i + 1 });
      i = j + 1;
      last = c;
    } else if (c === "`") {
      i = template(i + 1);
      last = "`";
    } else if (c === "{" && open.length) {
      open[open.length - 1]!++;
      i++;
      last = c;
    } else if (c === "}" && open.length && open.at(-1) === 0) {
      open.pop();
      i = template(i + 1);
      last = "`";
    } else if (c === "}" && open.length) {
      open[open.length - 1]!--;
      i++;
      last = c;
    } else if (c === "/" && (last === "" || /[(,=:[!&|?{};]/.test(last))) {
      // A regular expression: skip to its end, classes and escapes included.
      let j = i + 1;
      let cls = false;
      while (j < code.length && code[j] !== "\n" && (cls || code[j] !== "/")) {
        if (code[j] === "\\") j++;
        else if (code[j] === "[") cls = true;
        else if (code[j] === "]") cls = false;
        j++;
      }
      i = j + 1;
      last = "/";
    } else {
      if (!/\s/.test(c)) last = c;
      i++;
    }
  }
  return out;
}

/** Where the old word is in a source file's strings, as file:line. */
function inStrings(path: string): string[] {
  const src = read(path);
  return strings(src).flatMap((s) => (!s.text.match(OLD) ? [] : [`${path}:${lineAt(src, s.at)}: ${s.text.trim().slice(0, 100)}`]));
}

/** Where the old word is in a document, as file:line; `code` spans and blocks are what's typed, not said. */
function inDocument(path: string, text = read(path)): string[] {
  let fenced = false;
  return text.split("\n").flatMap((line, n) => {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced) return [];
    return [...line.replace(/`[^`]*`/g, "").matchAll(OLD)].length ? [`${path}:${n + 1}: ${line.trim().slice(0, 100)}`] : [];
  });
}

/** Whether this checkout has the cloud's site (apps/site), whose pages and styles are held here too. */
const SITE = existsSync(join(repo, "apps/site"));
const md = (dir: string) =>
  readdirSync(join(repo, dir))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `${dir}/${f}`);

describe("what Trail says, sends and stores calls it an approval, not a gate", () => {
  it("finds the old word in strings, and not in names, codes or comments", () => {
    const found = (src: string) => strings(src).flatMap((s) => [...s.text.matchAll(OLD)].map((m) => m[0]));
    expect(found('const gate = s; err("at_gate", `At the gate ${gate.name}`); // a gate')).toEqual(["gate"]);
    expect(found('x.split(/"/); y = "Waiting at a gate"; z = `a ${f(`gates ${n}`)} b`')).toEqual(["gate", "gates"]);
    expect(found('const r = /gate/; const s = "关口"')).toEqual(["关口"]);
  });

  it.each(["apps/cli/src", "apps/server/src", "packages/core/src", "packages/views/src"])("in the strings of %s", (dir) => {
    // The landing's words are its own; the built-in skills are checked as the documents they're made from.
    const files = sources(dir).filter((f) => !f.endsWith("builtinSkills.ts") && !f.endsWith("landing.tsx"));
    expect(files.flatMap(inStrings)).toEqual([]);
    // Nor its answer pass, or pass on for what an agent hands on: tests pass, in passing and passed through aren't that.
    const passing = files.flatMap((f) => {
      const src = read(f);
      return strings(src)
        .filter((s) => s.text !== "pass" && s.text !== "fail")
        .filter((s) => /\bpass(es|ed|ing)?\b/i.test(s.text.replace(/tests pass|in passing|passed through|where it said pass and fail/g, "")))
        .map((s) => `${f}:${lineAt(src, s.at)}: ${s.text.trim().slice(0, 100)}`);
    });
    expect(passing).toEqual([]);
  });

  it("in what the tests say they test", () => {
    // A test's name is read as what Trail does: approvals are approved or sent back. Time passes, tests fail,
    // and a word is found in passing; the CLI's test that the old words are gone names them.
    const fine = /knows pass or fail|minutes pass|time passes|in passing|it failed/g;
    const dirs = ["apps/cli/src", "apps/server/src", "apps/desktop/src", "packages/core/src", "packages/views/src"];
    const tests = (dir: string): string[] =>
      readdirSync(join(repo, dir), { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? tests(`${dir}/${d.name}`) : /\.test\.tsx?$/.test(d.name) ? [`${dir}/${d.name}`] : [],
      );
    const off = dirs.flatMap(tests).flatMap((f) => {
      const src = read(f);
      return [...src.matchAll(/\b(?:it|describe|test)(?:\.each\([^)]*\))?\(\s*(["'`])(.*?)\1/g)]
        .filter((m) => /\b(?:pass(?:es|ed)?|fail(?:s|ed)?|gates?)\b/i.test(m[2]!.replace(fine, "")))
        .map((m) => `${f}:${lineAt(src, m.index)}: ${m[2]}`);
    });
    expect(off).toEqual([]);
  });

  it("in trail help, the guide, and the rules and the skill Trail writes for agents' tools", () => {
    expect([...inDocument("help", HELP), ...inDocument("guide", GUIDE), ...inDocument("rules", RULES), ...inDocument("skill", ledgerSkill())]).toEqual([]);
  });

  it("in the documents, the /docs pages and the built-in skills", () => {
    const docs = [
      "AGENTS.md",
      "README.md",
      "CONTRIBUTING.md",
      "docs/glossary.md",
      ...(SITE ? md("apps/site/docs") : []),
      "skills/trail-project/SKILL.md",
      "skills/trail-result/SKILL.md",
      "skills/trail-skill/SKILL.md",
    ];
    expect(docs.flatMap((d) => inDocument(d))).toEqual([]);
  });

  it("in every language's words, the app's and the CLI's", () => {
    const dirs = ["packages/views/src/locales", "apps/cli/src/locales"];
    const off = dirs.flatMap((dir) =>
      readdirSync(join(repo, dir)).flatMap((f) =>
        Object.entries(JSON.parse(read(`${dir}/${f}`)) as Record<string, unknown>).flatMap(([k, v]) =>
          [...`${k} ${typeof v === "string" ? v : JSON.stringify(v)}`.matchAll(OLD)].length ? [`${dir}/${f}: ${k}`] : [],
        ),
      ),
    );
    expect(off).toEqual([]);
  });

  it("in the code's own names, codes and stored values, and the scripts", () => {
    // Words that only contain it.
    const others = /navigat|delegat|aggregat|gatekeeper|investigat|propagat/i;
    const dirs = ["apps/cli/src", "apps/server/src", "apps/desktop/src", "packages/core/src", "packages/views/src"];
    const files = [...dirs.flatMap(sources), "apps/server/scripts/smoke.sh"].filter((f) => !f.endsWith("builtinSkills.ts"));
    const off = files.flatMap((f) => {
      const src = read(f);
      return [...src.matchAll(/[\w-]*gate[\w-]*/gi)].filter((m) => !others.test(m[0])).map((m) => `${f}:${lineAt(src, m.index)} ${m[0]}`);
    });
    expect(off).toEqual([]);
    // The API's moves and decisions are approve and send_back.
    const old = files.flatMap((f) => {
      const src = withoutComments(read(f));
      return [...src.matchAll(/(["'])(pass|fail|passed|failed)\1/g)].map((m) => `${f}:${lineAt(src, m.index)} ${m[0]}`);
    });
    expect(old).toEqual([]);
  });

  it("finds the old names for approve and send back, and not words that only contain them", () => {
    expect(oldNames("relayPass(); tryFail(); onPassed(); mayPass; passKey; const passes = []; function pass(i) {}")).toEqual([
      "relayPass",
      "tryFail",
      "onPassed",
      "mayPass",
      "passKey",
      "const passes",
      "function pass",
    ]);
    expect(oldNames("setPassword(); hashPassword; passkey; bypass; onFailed(); authFailed; recordFailure(); clearFailures(); fail(c, 403)")).toEqual([]);
  });

  it("in the names the code and its styles give things", () => {
    // Words that only contain it.
    const others = /navigat|delegat|aggregat|gatekeeper|investigat|propagat/i;
    const dirs = ["apps/cli/src", "apps/server/src", "apps/desktop/src", "packages/core/src", "packages/views/src"];
    const files = dirs.flatMap(sources).filter((f) => !f.endsWith("builtinSkills.ts"));
    const off = files.flatMap((f) => {
      const src = withoutComments(read(f));
      return [...src.matchAll(OLD_NAMES)].map((m) => `${f}:${lineAt(src, m.index)} ${m[0]}`);
    });
    expect(off).toEqual([]);
    // A style's classes and variables, as the code's names are.
    const css = styles(["apps/desktop/src", "apps/web/src", "packages/views/src", ...(SITE ? ["apps/site/src"] : [])]).flatMap((f) => {
      const src = read(f);
      return [...src.matchAll(/[\w-]*(?:gate|pass|fail)[\w-]*/gi)].filter((m) => !others.test(m[0])).map((m) => `${f}:${lineAt(src, m.index)} ${m[0]}`);
    });
    expect(css).toEqual([]);
  });
});

/**
 * Names in code that call approving pass and sending back fail: relayPass, tryFail, onPassed, passKey, a `pass`
 * declared. Not password, passkey or bypass, and not failed for what didn't go through (onFailed, recordFailure).
 */
const OLD_NAMES = /\b\w*(?:Pass(?:ed|es)?|Fail)\b|\b(?:pass|fail)(?:ed|es)?[A-Z]\w*|\b(?:const|let|var|function)\s+pass(?:es)?\b/g;
const oldNames = (src: string) => [...src.matchAll(OLD_NAMES)].map((m) => m[0]);
