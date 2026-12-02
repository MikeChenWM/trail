import { describe, expect, it } from "vitest";
import { commentInput, resumeCommand, sessionInput } from "./index";

const s = { client: "claude-code", id: "342b1858-86e1", host: "mac", folder: "~/code/trail" };

describe("resumeCommand", () => {
  it("resumes in the session's folder", () => {
    expect(resumeCommand(s)).toBe("cd ~/'code/trail' && claude --resume 342b1858-86e1");
    expect(resumeCommand({ ...s, client: "codex" })).toBe("cd ~/'code/trail' && codex resume 342b1858-86e1");
    expect(resumeCommand({ ...s, folder: "~" })).toBe("cd ~ && claude --resume 342b1858-86e1");
  });
  it("is null for a tool it can't resume", () => expect(resumeCommand({ ...s, client: "grok" })).toBeNull());
  it("quotes the folder, so nothing in it runs", () => {
    expect(resumeCommand({ ...s, folder: "/tmp/a'; touch x" })).toBe("cd '/tmp/a'\\''; touch x' && claude --resume 342b1858-86e1");
    expect(resumeCommand({ ...s, folder: "~/$(touch x)" })).toBe("cd ~/'$(touch x)' && claude --resume 342b1858-86e1");
  });
});

describe("sessionInput", () => {
  it.each(["a; rm -rf ~", "$(x)", "--dangerous", "a b", ""])("refuses the id %j", (id) => expect(sessionInput.safeParse({ ...s, id }).success).toBe(false));
  it("refuses line breaks in the folder", () => expect(sessionInput.safeParse({ ...s, folder: "~/a\nrm" }).success).toBe(false));
  it("rides on a comment, which takes one without a session too", () => {
    expect(commentInput.safeParse({ body: "Next: ship", session: s }).success).toBe(true);
    expect(commentInput.safeParse({ body: "Next: ship" }).success).toBe(true);
  });
});

import { ownSessionLines } from "./index";

describe("each record in its own session", () => {
  it("says how in the agent's own tool, and what to fall back on", () => {
    expect(ownSessionLines("claude-code", "Sam").join("\n")).toMatch(/start_session.*Agent tool/s);
    expect(ownSessionLines("codex-cli", "Sam").join("\n")).toMatch(/spawn_agent.*lowercase/s);
    expect(ownSessionLines("muse", "Sam").join("\n")).toMatch(/your tool's own way/);
    expect(ownSessionLines(null, "Sam").join("\n")).toMatch(/Where your tool can't, do it here/);
    expect(ownSessionLines("codex", "Sam").join("\n")).toMatch(/start at once, side by side/);
  });
  it("names a session only where the tool takes a free name", () => {
    const codex = ownSessionLines("codex", "Sam").join("\n");
    expect(codex).not.toMatch(/Name it/); // task_name takes lowercase, digits and _ only
    expect(codex).toMatch(/key and title in its message/);
    expect(ownSessionLines("claude-code", "Sam").join("\n")).toMatch(/Name it "<key> <title>"/);
    expect(ownSessionLines("gemini", "Sam").join("\n")).toMatch(/Put the key and title.*your tool's own way|your tool's own way[\s\S]*Put the key and title/);
  });
  it("tells a session started for one record not to start another", () => {
    for (const c of ["claude-code", "codex", null]) expect(ownSessionLines(c, "Sam")[0]).toMatch(/If you were started for one record, do it here\./);
  });
  it("says how Claude runs them side by side, and that a card waits for the person", () => {
    const claude = ownSessionLines("claude-code", "Sam").join("\n");
    expect(claude).toMatch(/run_in_background/);
    expect(claude).toMatch(/card they start/);
  });
  it("sends Copilot's work to a subagent, not a cloud agent that can't move the record", () =>
    expect(ownSessionLines("copilot", "Sam").join("\n")).not.toMatch(/create_pull_request_with_copilot/));
});

import { tidyLines, tidyHandle, type DoneSession } from "./index";

describe("tidying away a record's session once it's done", () => {
  const ptr = (client: string, app?: string) => ({ client, id: "abc-1", host: "mac", folder: "~/x", ...(app ? { app } : {}) });
  const done = (client: string, app?: string): DoneSession => ({
    session: { ...ptr(client, app), at: "2026-11-26T10:00:00Z" },
    records: [{ key: "T-72", title: "A record", stage: { name: "Done", type: "done" } }],
  });
  const main = ptr("claude-code", "local_main");
  it("names Claude's desktop session by the id archive_session takes, and only that one", () => {
    expect(tidyHandle(done("claude-code", "local_9f").session)).toBe("local_9f");
    expect(tidyHandle(done("claude-code").session)).toBeUndefined(); // a terminal session has nothing to archive
    const lines = tidyLines([done("claude-code", "local_9f")], main, "Sam").join("\n");
    expect(lines).toMatch(/archive_session/);
    expect(lines).toContain('T-72 "A record" · local_9f');
  });
  it("says only what it started, by its own id, and never one still working or open", () => {
    const lines = tidyLines([done("claude-code", "local_9f")], main, "Sam").join("\n");
    expect(lines).toMatch(/startedBy local_main/);
    expect(lines).toMatch(/not one still working or that Sam has open/);
  });
  it("says nothing where the one asking can't archive", () => {
    expect(tidyLines([done("claude-code", "local_9f")], ptr("claude-code"), "Sam")).toEqual([]);
    expect(tidyLines([done("codex")], ptr("codex"), "Sam")).toEqual([]); // spawn_agent's task-named subagents have no close
  });
  it("reads as one loop where the tool can tidy: start, follow, archive", () => {
    expect(ownSessionLines("claude-code", "Sam").join("\n")).toMatch(
      /follow it here with trail next, which says when its record is done and its session can be archived/,
    );
    expect(ownSessionLines("cursor", "Sam").join("\n")).not.toMatch(/archived/);
  });
});
