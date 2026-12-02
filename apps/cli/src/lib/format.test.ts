import { describe, expect, it } from "vitest";
import { clockTime, HERE_PATH, localTime, onlyHereLines, pad, withHints } from "./format.ts";

describe("pad", () => {
  it("fills to the width", () => expect(pad("ab", 4)).toBe("ab  "));
  it("counts CJK as two columns", () => expect(pad("中文", 6)).toBe("中文  "));
  it("never cuts", () => expect(pad("longer", 3)).toBe("longer"));
});

describe("HERE_PATH", () => {
  const found = (s: string) => HERE_PATH.exec(s)?.[1];
  it("finds a path only this machine has", () => {
    expect(found("See /Users/me/notes/plan.md for more")).toBe("/Users/me/notes/plan.md");
    expect(found("在：~/Desktop/report.pdf")).toBe("~/Desktop/report.pdf");
    expect(found("(/tmp/out.log)")).toBe("/tmp/out.log");
    expect(found("C:\\Users\\me\\a.txt")).toBe("C:\\Users\\me\\a.txt");
  });
  it("leaves paths in the repo and addresses alone", () => {
    expect(found("Changed apps/cli/src/cli.ts")).toBeUndefined();
    expect(found("https://example.com/Users/me")).toBeUndefined();
  });
});

describe("onlyHereLines", () => {
  it("says when a note names a path only this machine has", () => {
    expect(onlyHereLines("Notes in /Users/me/plan.md", "A-12")).toEqual([
      "/Users/me/plan.md is only on this machine; whoever reads A-12 elsewhere can't open it. Put the file on the record (trail comment A-12 --attach <file>) or commit it.",
    ]);
  });
  it("leaves paths in code alone", () => {
    expect(onlyHereLines("Run `cat /tmp/x.log`, then\n```\nls ~/Desktop\n```", "A-12")).toEqual([]);
  });
});

describe("times", () => {
  const at = "2026-11-27T07:18:00.000Z";
  it("read on the person's clock", () => {
    expect(localTime(at, "Asia/Shanghai")).toBe("2026-11-27 15:18");
    expect(localTime(at, "America/Los_Angeles")).toBe("2026-11-26 23:18");
    expect(clockTime(new Date(at), "Asia/Shanghai")).toBe("15:18");
  });
  it("midnight is 00, never 24", () => expect(localTime("2026-11-27T16:05:00.000Z", "Asia/Shanghai")).toBe("2026-11-28 00:05"));
});

describe("withHints: what --json carries of the text", () => {
  const item = { key: "AD-3", title: "trail next lists what isn't started", last: { note: "Ship it? trail show AD-3 has the shots" } };
  it("puts every line that tells the reader to run something, and the data lacks, into hints", () => {
    const text = [
      "AD-3 → Shipped",
      "Made something on the way that's still only on this machine? trail comment AD-3 --attach <file>",
      "Not read for AD-3 yet: how to write it. trail skill trail-result --for AD-3, then check it.",
    ].join("\n");
    expect((withHints({ item }, text) as { hints: string[] }).hints).toEqual(text.split("\n").slice(1));
  });
  it("leaves out what the data says already: a title, a note, a hint it has", () => {
    const text = ["AD-3   P2 Bug  Todo  general  trail next lists what isn't started  · Claude · 1m ago", "  Ship it? trail show AD-3 has the shots"].join(
      "\n",
    );
    expect(withHints({ item }, text)).toEqual({ item });
    const hints = ["Finished. Keep it? trail skill trail-skill --for AD-3"];
    expect(withHints({ item, hints }, hints[0]!)).toEqual({ item, hints });
  });
  it("adds what's said beside the output, whatever it is", () =>
    expect(withHints({ item }, "AD-3", ["Showing the first 200; narrow it with --limit."])).toEqual({
      item,
      hints: ["Showing the first 200; narrow it with --limit."],
    }));
  it("keeps lists and plain values as they are", () => expect(withHints([1], "trail ls")).toEqual([1]));
});
