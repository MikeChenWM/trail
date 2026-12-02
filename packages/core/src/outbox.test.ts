import { describe, expect, it } from "vitest";
import { captureFate, elsewhere, sameCapture } from "./outbox";

// One policy for a record made while the server couldn't be reached, in the CLI's outbox and the app's alike.
describe("what becomes of a capture that waited", () => {
  it("keeps waiting while nothing says anything about the record itself", () => {
    for (const e of [
      {},
      { status: 0, code: "offline" },
      { status: 401, code: "unauthorized" },
      { status: 429 },
      { status: 503 },
      { status: 409, code: "workspace_moved" },
      { status: 403, code: "agent_stopped" },
    ])
      expect(captureFate(e), JSON.stringify(e)).toBe("wait");
  });
  it("goes to the default project when its project is gone", () => {
    expect(captureFate({ status: 404, code: "unknown_project" })).toBe("elsewhere");
    expect(elsewhere({ key: "k1", title: "Book the van", project: "errands", kind: "idea", body: "x" })).toEqual({
      key: "k1",
      title: "Book the van",
      body: "x",
    });
  });
  it("is refused, and kept with why, for anything else", () => {
    expect(captureFate({ status: 400, code: "invalid_input" })).toBe("refused");
    expect(captureFate({ status: 400, code: "unknown_kind" })).toBe("refused");
    expect(captureFate({ status: 413, code: "too_large" })).toBe("refused");
  });
  it("keeps one when the same is saved again while it waits: the same key, or the same title in the same project", () => {
    expect(sameCapture({ key: "a", title: "Fix login" }, { key: "a", title: "Fix the login" })).toBe(true);
    expect(sameCapture({ key: "a", title: "Fix login ", project: "web" }, { key: "b", title: "Fix login", project: "web" })).toBe(true);
    expect(sameCapture({ key: "a", title: "Fix login", project: "web" }, { key: "b", title: "Fix login", project: "app" })).toBe(false);
  });
});
