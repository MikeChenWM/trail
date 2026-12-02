import { describe, expect, it } from "vitest";
import { canonicalClient, changeKind, changesByKind, changesInput, clientLabel, clientOn, registerInput } from "./index";

describe("changeKind", () => {
  it.each([
    ["apps/server/src/store.ts", "code"],
    ["packages/core/src/transitions.test.ts", "test"],
    ["src/__tests__/a.tsx", "test"],
    ["pkg/thing_test.go", "test"],
    ["tests/test_api.py", "test"],
    ["docs/design.md", "docs"],
    ["README.md", "docs"],
    ["pnpm-lock.yaml", "generated"],
    ["apps/web/dist/index.js", "generated"],
    ["src/__snapshots__/a.test.ts.snap", "generated"],
    ["public/app.min.js", "generated"],
    ["api/v1/thing.pb.go", "generated"],
  ])("%s is %s", (path, kind) => expect(changeKind(path)).toBe(kind));
});

describe("changesByKind", () => {
  it("adds up lines per kind and leaves out empty kinds", () => {
    const files = [
      { path: "a.ts", added: 10, removed: 2 },
      { path: "b.ts", added: 5, removed: 0 },
      { path: "a.test.ts", added: 7, removed: 1 },
      { path: "logo.png", added: 0, removed: 0, binary: true },
    ];
    expect(changesByKind(files)).toEqual([
      { kind: "code", files: 3, added: 15, removed: 2 },
      { kind: "test", files: 1, added: 7, removed: 1 },
    ]);
  });
});

describe("changesInput", () => {
  it("caps the file list", () => {
    const files = Array.from({ length: 301 }, (_, i) => ({ path: `f${i}.ts`, added: 1, removed: 0 }));
    const r = changesInput.safeParse({ branch: "x", base: "main", commits: 1, file_count: 301, added: 301, removed: 0, files });
    expect(r.success).toBe(false);
  });
});

describe("agent clients", () => {
  it("files one client under one id, whatever it called itself", () => {
    expect(canonicalClient("cursor-agent")).toBe("cursor");
    expect(canonicalClient("agy")).toBe("antigravity");
    expect(canonicalClient("gemini-cli")).toBe("gemini");
    expect(canonicalClient("something-new")).toBe("something-new");
    expect(registerInput.parse({ client: "Grok-CLI" }).client).toBe("grok");
  });
  it("keeps products that share a name apart: Grok Build and Grok Bot, Muse Code and Muse", () => {
    expect(clientOn("grok", "grok-bot-vm-52080506")).toBe("grok-bot");
    expect(clientOn("grok", "Sams-MacBook-Pro.local")).toBe("grok");
    expect(clientOn("grokbot", null)).toBe("grok-bot");
    expect([clientLabel("grok"), clientLabel("grok-bot"), clientLabel("muse"), clientLabel("muse-from-meta")]).toEqual([
      "Grok Build",
      "Grok Bot",
      "Muse Code",
      "Muse",
    ]);
  });
});
