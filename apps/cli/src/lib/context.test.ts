import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "../cli.ts";
import { context } from "./context.ts";

describe("context", () => {
  let dir: string;
  const was = process.env.TRAIL_CONFIG;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "trail-cli-test-"));
    // A machine signed in as an agent of its own, and a person's sign-in.
    writeFileSync(
      join(dir, "config.json"),
      JSON.stringify({
        profiles: { default: { url: "http://localhost:1", token: "t", agent: "grok-bot" }, me: { url: "http://localhost:1", token: "p" } },
      }),
    );
    process.env.TRAIL_CONFIG = join(dir, "config.json");
  });
  afterAll(() => {
    if (was === undefined) delete process.env.TRAIL_CONFIG;
    else process.env.TRAIL_CONFIG = was;
    rmSync(dir, { recursive: true, force: true });
  });
  it("is the agent the environment names, on a person's sign-in", () =>
    expect(context(parse(["--profile", "me"]).opt, [], { CLAUDECODE: "1" }).agent).toBe("claude-code"));
  it("is the agent this machine is signed in as, when nothing else says", () => {
    expect(context(parse([]).opt, [], {}).agent).toBe("grok-bot");
    // Said outright, it's a person.
    expect(context(parse([]).opt, [], { TRAIL_AGENT: "0" }).agent).toBeNull();
  });
  it("is the agent this machine is signed in as, whatever another tool left in the environment", () => {
    expect(context(parse([]).opt, [], { CURSOR_AGENT: "1" }).agent).toBe("grok-bot");
    expect(context(parse([]).opt, [], { AI_AGENT: "claude-code_2-1-330_agent", CODEX_THREAD_ID: "t" }).agent).toBe("grok-bot");
    // TRAIL_AGENT is said outright, so it still wins.
    expect(context(parse([]).opt, [], { TRAIL_AGENT: "goose", CURSOR_AGENT: "1" }).agent).toBe("goose");
  });
  it("says which variable it guessed the agent from, and nothing when it was named or signed in", () => {
    expect(context(parse(["--profile", "me"]).opt, [], { CURSOR_AGENT: "1" })).toMatchObject({ agent: "cursor", agentFrom: "CURSOR_AGENT=1" });
    expect(context(parse(["--profile", "me"]).opt, [], { TRAIL_AGENT: "grok-bot", CURSOR_AGENT: "1" }).agentFrom).toBeUndefined();
    expect(context(parse([]).opt, [], { CURSOR_AGENT: "1" }).agentFrom).toBeUndefined();
  });
  it("refuses a --model that isn't one short line", () => {
    expect(() => context(parse(["--model", "x".repeat(65)]).opt, [], {})).toThrow(/--model takes/);
    expect(() => context(parse(["--model", " "]).opt, [], {})).toThrow(/--model takes/);
    expect(context(parse(["--model", "Opus 5.5"]).opt, [], {}).opt.model).toBe("Opus 5.5");
  });
  it("starts with nothing learned", () => expect(context(parse(["ls"]).opt, ["ls"], {})).toMatchObject({ args: ["ls"], outboxTried: false }));
});
