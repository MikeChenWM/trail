import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "../cli.ts";
import { context } from "./context.ts";
import { agentProfileName, clientId, guessAgent, guessedLine, mixedLine, modelFor } from "./identity.ts";

const detect = (env: NodeJS.ProcessEnv) => guessAgent(env)?.client ?? null;

describe("guessAgent", () => {
  it("is nobody with nothing set", () => expect(guessAgent({})).toBeNull());
  it("reads AI_AGENT, the marker agents share", () => expect(detect({ AI_AGENT: "claude-code_2-1-330_agent" })).toBe("claude-code"));
  it("knows each tool's own marker", () => {
    expect(detect({ CLAUDECODE: "1" })).toBe("claude-code");
    expect(detect({ CODEX_SANDBOX: "seatbelt" })).toBe("codex");
    expect(detect({ CURSOR_AGENT: "1" })).toBe("cursor");
    expect(detect({ GEMINI_CLI: "1" })).toBe("gemini");
    expect(detect({ OPENCODE: "1" })).toBe("opencode");
  });
  it("takes Codex's markers last, since agents Codex starts inherit them", () => {
    expect(detect({ CODEX_THREAD_ID: "t" })).toBe("codex");
    expect(detect({ CODEX_THREAD_ID: "t", OPENCODE: "1" })).toBe("opencode");
    expect(detect({ CODEX_SANDBOX: "seatbelt", CURSOR_AGENT: "1" })).toBe("cursor");
    expect(detect({ CODEX_SANDBOX_NETWORK_DISABLED: "1", CLAUDECODE: "1" })).toBe("claude-code");
  });
  it("says when another product's marker is set too, and not for two of one product's", () => {
    expect(guessAgent({ CLAUDECODE: "1", CODEX_THREAD_ID: "t" })).toEqual({ client: "claude-code", from: "CLAUDECODE=1", also: "CODEX_THREAD_ID=t" });
    expect(guessAgent({ AI_AGENT: "claude-code_2_agent", CLAUDECODE: "1" })?.also).toBeUndefined();
    expect(guessAgent({ CODEX_SANDBOX: "seatbelt", CODEX_THREAD_ID: "t" })?.also).toBeUndefined();
    const line = mixedLine("claude-code", "CLAUDECODE=1", "CODEX_THREAD_ID=t");
    expect(line).toContain("CODEX_THREAD_ID=t");
    expect(line).toContain("TRAIL_AGENT=<client>");
  });
  it("lets TRAIL_AGENT override, and TRAIL_AGENT=0 mean a person", () => {
    expect(guessAgent({ TRAIL_AGENT: "0", CLAUDECODE: "1" })).toBeNull();
    expect(guessAgent({ TRAIL_AGENT: "", AI_AGENT: "codex" })).toBeNull();
    expect(guessAgent({ TRAIL_AGENT: "Codex CLI", CLAUDECODE: "1" })).toEqual({ client: "codex" });
  });
  it("names the variable it guessed from", () => {
    expect(guessAgent({ CURSOR_AGENT: "1" })).toEqual({ client: "cursor", from: "CURSOR_AGENT=1" });
    expect(guessAgent({ AI_AGENT: "codex_1_agent" })).toEqual({ client: "codex", from: "AI_AGENT=codex_1_agent" });
  });
  it("is no guess when TRAIL_AGENT names it", () => expect(guessAgent({ TRAIL_AGENT: "grok-bot", CURSOR_AGENT: "1" })).toEqual({ client: "grok-bot" }));
  it("says, in one line, how to set a wrong guess right", () => {
    const line = guessedLine("cursor", "CURSOR_AGENT=1", "Cursor");
    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("CURSOR_AGENT=1");
    expect(line).toContain("TRAIL_AGENT=<client>");
    expect(line).toContain("trail login --agent");
    expect(line).toContain('trail agent delete "Cursor"');
  });
});

describe("clientId", () => {
  it("makes a name a client id", () => expect(clientId("Claude Code!")).toBe("claude-code"));
  it("knows a product by its other names", () => {
    expect(clientId("claude")).toBe("claude-code");
    expect(clientId("Codex CLI")).toBe("codex");
  });
  it("is null when nothing is left", () => expect(clientId("--- !!")).toBeNull());
  it("keeps 32 characters", () => expect(clientId("a".repeat(40))).toBe("a".repeat(32)));
});

describe("agentProfileName", () => {
  it("is the agent's under the default sign-in, and the person's name under another", () => {
    expect(agentProfileName("codex", "default")).toBe("agent:codex");
    expect(agentProfileName("codex", "work")).toBe("agent:codex:work");
  });
});

describe("modelFor", () => {
  let dir: string;
  const was = process.env.TRAIL_CONFIG;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "trail-model-"));
    process.env.TRAIL_CONFIG = join(dir, "config.json");
  });
  afterEach(() => {
    if (was === undefined) delete process.env.TRAIL_CONFIG;
    else process.env.TRAIL_CONFIG = was;
    rmSync(dir, { recursive: true, force: true });
  });
  const run = (argv: string[], env: NodeJS.ProcessEnv) => modelFor(context(parse(argv).opt, [], env), { name: "agent:claude-code" }, env);

  it("is said once a session and carried by its later commands, each session its own", () => {
    const one = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s1" };
    const two = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s2" };
    expect(run([], one)).toBeNull();
    expect(run(["--model", "Opus 5.5"], one)).toBe("Opus 5.5");
    expect(run([], one)).toBe("Opus 5.5");
    expect(run([], two)).toBeNull();
    expect(run([], { ...two, TRAIL_MODEL: "Sonnet 5.5" })).toBe("Sonnet 5.5");
    expect(run([], two)).toBe("Sonnet 5.5");
    expect(run([], one)).toBe("Opus 5.5");
    // Said again, the later one holds.
    expect(run(["--model", "Fable 5.2"], one)).toBe("Fable 5.2");
    expect(run([], one)).toBe("Fable 5.2");
  });

  it("is kept for the sign-in where no session is detected", () => {
    const own = { TRAIL_AGENT: "grok-bot" };
    expect(run(["--model", "Grok 5"], own)).toBe("Grok 5");
    expect(run([], own)).toBe("Grok 5");
    expect(Object.keys(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).models)).toEqual(["sign-in:agent:claude-code"]);
  });
});
