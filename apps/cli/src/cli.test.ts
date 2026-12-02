import { describe, expect, it } from "vitest";
import { ARGS, COMMANDS, HELP, internal, parse, withNext } from "./cli.ts";
import { closest, findCommand, helpFor } from "./help.ts";
import { decision } from "./lib/record.ts";

describe("parse", () => {
  it("reads options and the words between them", () => {
    const { opt, args } = parse(["move", "12", "in-progress", "--note", "why", "--show", "a.png", "--show", "b.png", "--json"]);
    expect(args).toEqual(["move", "12", "in-progress"]);
    expect(opt).toMatchObject({ note: "why", show: ["a.png", "b.png"], json: true, changes: false });
  });
  it("knows the short ones", () => expect(parse(["ls", "-m", "n", "-h", "-v"]).opt).toMatchObject({ note: "n", help: true, version: true }));
  it("takes none of the flags cut for another way to say the same", () => {
    for (const gone of ["-q", "--status", "--body-file", "--instructions-file", "--client", "--force"])
      expect(() => parse(["ls", gone, "x"]), gone).toThrow(expect.objectContaining({ code: "unknown_option" }));
  });
  it("refuses what it doesn't know as a usage error, with a code and what was likely meant", () => {
    expect(() => parse(["ls", "--bogus"])).toThrow(
      expect.objectContaining({ exitCode: 2, code: "unknown_option", message: "Unknown option --bogus.", next: null }),
    );
    expect(() => parse(["ls", "--limt", "3"])).toThrow(expect.objectContaining({ code: "unknown_option", next: "Did you mean --limit?" }));
    expect(() => parse(["ls", "--limit"])).toThrow(
      expect.objectContaining({ exitCode: 2, code: "missing_value", message: "--limit takes a value: --limit <value>." }),
    );
  });
});

describe("the command table", () => {
  const rows = COMMANDS.flatMap((s) => s.rows).filter((r) => typeof r !== "string");
  const names = [...new Set(rows.map((r) => r.name))];
  it("runs every command it names, from one of its rows", () => {
    for (const n of names)
      expect(
        rows.filter((r) => r.name === n && r.run),
        n,
      ).toHaveLength(1);
    expect(findCommand(COMMANDS, "nope")).toBeUndefined();
  });
  it("has help that is about the command each row names", () => {
    for (const r of rows) for (const [i, l] of (r.help ?? []).entries()) expect(l, r.name).toMatch(i ? /^ {3,}\S/ : new RegExp(`^ {2}trail ${r.name}( |$)`));
  });
  it("lists every command in help", () => {
    expect(rows.filter((r) => !r.help).map((r) => r.name)).toEqual([]);
  });
  it("is one command for each thing, nothing kept beside it for what came before", () => {
    expect(names.sort()).toEqual(
      [
        "new",
        "ls",
        "show",
        "edit",
        "search",
        "results",
        "decisions",
        "why",
        "file",
        "move",
        "result",
        "drop",
        "approve",
        "send-back",
        "projects",
        "project",
        "next",
        "status",
        "brief",
        "skill",
        "agents",
        "skills",
        "agent",
        "outbox",
        "upgrade",
        "comment",
        "link",
        "relate",
        "web",
        "workspace",
        "login",
        "rules",
        "sessions",
        "language",
        "whoami",
        "doctor",
      ].sort(),
    );
    for (const gone of ["start", "ship", "accept", "reject", "close", "reopen", "register", "members", "leave", "kind"])
      expect(findCommand(COMMANDS, gone), gone).toBeUndefined();
    // Typed anyway, each answers with the one there is now.
    const commandNames = COMMANDS.flatMap((s) => s.rows).flatMap((r) => (typeof r === "string" ? [] : [r.name]));
    const now = {
      start: "move",
      ship: "move",
      reopen: "move",
      accept: "approve",
      reject: "send-back",
      close: "drop",
      register: "login",
      leave: "comment",
      members: "agents",
    };
    for (const [gone, one] of Object.entries(now)) expect(closest(gone, commandNames), gone).toBe(one);
    expect(HELP).not.toMatch(/skills (scan|updates|drop)|icon --save|trail link <ref> <other-ref>|--save marks/);
  });
  it("decides with approve and send-back, and no longer knows pass or fail", () => {
    expect(findCommand(COMMANDS, "pass")).toBeUndefined();
    expect(findCommand(COMMANDS, "fail")).toBeUndefined();
    expect(closest("pass", ["approve", "send-back"])).toBe("approve");
    expect(closest("fail", ["approve", "send-back"])).toBe("send-back");
    expect(decision("pass")).toBeNull();
    expect(decision("fail")).toBeNull();
    expect(decision("approve")).toBe("approve");
    expect(decision("send-back")).toBe("send_back");
    expect(HELP).toContain("trail approve <ref>");
    expect(HELP).not.toMatch(/\bgates?\b/i);
  });
  it("takes every option a usage line names", () => {
    const named = new Set([...HELP.matchAll(/ \[?--([a-z][\w-]*)/g)].map((m) => m[1]!));
    for (const f of named) expect(Object.keys(ARGS.options), f).toContain(f);
  });
});

/** How help for one command was found before the table: lines read off the whole help text. */
function helpFromText(cmd: string, sub?: string): string | null {
  const out: string[] = [];
  let take = false;
  for (const l of HELP.split("\n")) {
    const m = /^ {2}trail ([\w-]+)(?: ([\w|-]+))?/.exec(l);
    if (m) take = m[1] === cmd && (!sub || !m[2] || m[2].split("|").includes(sub));
    else if (!/^ {3,}\S/.test(l)) take = false;
    if (take) out.push(l);
  }
  return out.length ? `${out.join("\n")}\n\nEvery command: trail help. Agents: trail skill` : null;
}

describe("helpFor", () => {
  it("is the lines about one command", () => {
    const move = helpFor(COMMANDS, "move")!;
    expect(move.split("\n")[0]).toMatch(/^ {2}trail move <ref> <stage>/);
    expect(move).toContain("--show none");
    expect(move).not.toContain("trail result");
    expect(move.endsWith("\n\nEvery command: trail help. Agents: trail skill")).toBe(true);
  });
  it("narrows to a subcommand", () => {
    expect(helpFor(COMMANDS, "project", "add")!.match(/^ {2}trail /gm)).toHaveLength(1);
    expect(helpFor(COMMANDS, "project", "icon")!.match(/^ {2}trail project icon/gm)).toHaveLength(1);
    expect(helpFor(COMMANDS, "project", "repo")).toContain("trail project repo [<project>] [<repo>]");
  });
  it("is null for what help doesn't name", () => expect(helpFor(COMMANDS, "nope")).toBeNull());
  it("finds what reading the help text finds, for every command and subcommand", () => {
    const subs = [undefined, ...new Set([...HELP.matchAll(/^ {2}trail [\w-]+ ([\w|-]+)/gm)].flatMap((m) => m[1]!.split("|"))), "nope"];
    for (const name of [...new Set(COMMANDS.flatMap((s) => s.rows).flatMap((r) => (typeof r === "string" ? [] : [r.name])))])
      for (const sub of subs) expect(helpFor(COMMANDS, name, sub), `${name} ${sub ?? ""}`).toBe(helpFromText(name, sub));
  });
});

describe("what an error says to do next", () => {
  const e = (code: string, message: string, details?: unknown) => ({ code, message, next: null, ...(details ? { details } : {}) });
  it("names the flag of a field the server refused", () =>
    expect(withNext(e("invalid_input", 'priority is P0, P1, P2 or P3, not "P5".', { fields: ["priority"] }), 2, ["edit", "AD-2"]).next).toBe(
      "Fix --priority and run it again.",
    ));
  it("points a usage error that says nothing to do at the command's help, and only then", () => {
    expect(withNext(e("missing_name", "Missing project name."), 2, ["project", "add"]).next).toBe("How it's used: trail help project add");
    expect(withNext(e("missing_stage", "Missing stage: trail move <ref> <stage>."), 2, ["move", "1"]).next).toBeNull();
    expect(withNext(e("unknown_project", 'No project "x". Projects: general.'), 2, ["ls"]).next).toBeNull();
    expect(withNext(e("not_found", "No record AD-9 in this workspace."), 1, ["show"]).next).toBeNull();
  });
  it("guesses the command meant, from other tools' words and slips of a letter", () => {
    const names = [...new Set(COMMANDS.flatMap((s) => s.rows).flatMap((r) => (typeof r === "string" ? [] : [r.name])))];
    expect([closest("list", names), closest("create", names), closest("shw", names), closest("nxt", names), closest("frobnicate", names)]).toEqual([
      "ls",
      "new",
      "show",
      "next",
      undefined,
    ]);
  });
});

describe("an error nobody expected", () => {
  it("reads as error[internal], with what to do", () => {
    const e = internal(new Error("EISDIR: illegal operation on a directory"));
    expect(e.line).toBe("error[internal]: EISDIR: illegal operation on a directory. Run it again; if it keeps failing, trail doctor checks this machine.");
    expect(e.exitCode).toBe(1);
  });
  it("keeps the message's own next step when it says one", () =>
    expect(internal(new Error("config.json isn't valid JSON. Fix it: trail login")).body).toEqual({
      code: "internal",
      message: "config.json isn't valid JSON. Fix it: trail login",
      next: null,
    }));
});
