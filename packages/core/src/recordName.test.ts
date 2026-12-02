// A record is named to a person by what the work is, not only its key: "what is that number?" was the question.
import { describe, expect, it } from "vitest";
import { recordName, tidyLines, type DoneSession } from "./index";

describe("naming a record to a person", () => {
  it("says the key and what the work is", () => {
    expect(recordName({ key: "T-12", title: "Fix the sign-in page" })).toBe('T-12 "Fix the sign-in page"');
  });
  // Agents read and relay it: the title is whole, never a half sentence ending in "…" (design.md, Product principles 7).
  it("keeps a long title whole, on one line", () => {
    const long = `${"word ".repeat(40)}end`;
    expect(recordName({ key: "T-12", title: long })).toBe(`T-12 "${long}"`);
    expect(recordName({ key: "T-3", title: "two\nlines" })).toBe('T-3 "two lines"');
  });
  it("in any language", () => {
    const title = "给人看的输出不要截断：标题、摘要、提问和说明都要完整，长了就换行".repeat(3);
    expect(recordName({ key: "T-1", title })).toBe(`T-1 "${title}"`);
  });
  it("falls back to the key only when there's no title", () => {
    expect(recordName({ key: "T-9", title: "  " })).toBe("T-9");
  });
  it("names every record of a session that can be tidied away, not only one", () => {
    const self = { client: "claude-code", id: "main", host: "mac", folder: "~/x", app: "local_main" };
    const done: DoneSession = {
      session: { client: "claude-code", id: "s1", host: "mac", folder: "~/x", app: "local_9f", at: "2026-11-26T10:00:00Z" },
      records: [
        { key: "T-4", title: "Logo", stage: { name: "Done", type: "done" } },
        { key: "T-5", title: "Landing page", stage: { name: "Done", type: "done" } },
      ],
    };
    expect(tidyLines([done], self, "Sam").join("\n")).toContain('T-4 "Logo", T-5 "Landing page" · local_9f');
  });
});
