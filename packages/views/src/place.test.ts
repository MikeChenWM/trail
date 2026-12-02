import { describe, expect, it } from "vitest";
import { HOME, HOME_ADDRESS, addressOf, notHere, opened, placeAt, type Place } from "./place";

describe("addresses", () => {
  it.each(["/needs-you", "/open", "/finished", "/agents", "/skills", "/projects/launch", "/skills/abc"])("%s comes back as itself", (path) => {
    expect(addressOf(placeAt(path)!, "T")).toBe(path);
  });
  it("home is /needs-you", () => {
    expect(placeAt(HOME_ADDRESS)).toEqual(HOME);
    expect(addressOf(HOME, "T")).toBe(HOME_ADDRESS);
    expect(HOME_ADDRESS).toBe("/needs-you");
  });
  it("/overview, a page no longer there, opens home and is sent on", () => {
    expect(placeAt("/overview")).toEqual(HOME);
    expect(addressOf(placeAt("/overview")!, "T")).toBe(HOME_ADDRESS);
  });
  it("/ opens home and is sent on, since it's the landing's on the cloud", () => {
    expect(placeAt("/")).toEqual(HOME);
    expect(addressOf(placeAt("/")!, "T")).toBe(HOME_ADDRESS);
  });
  it("no place's address is /", () => {
    const places: Place[] = [
      HOME,
      ...["open", "finished", "agents", "skills", "project:a"].map((view) => ({ view, over: [] }) as Place),
      { view: "needs-you", over: [{ record: 3 }] },
      { view: "skills", over: [{ skill: "s" }] },
    ];
    for (const p of places) expect(addressOf(p, "T")).not.toBe("/");
  });
  it("a record goes by its key", () => {
    for (const path of ["/r/T-12", "/r/t-12", "/r/12"]) expect(addressOf(placeAt(path)!, "T")).toBe("/r/T-12");
    expect(placeAt("/r/T-12")!.over).toEqual([{ record: 12, key: "T-12" }]);
  });
  it("keeps what it was asked for while whose it is isn't known, or isn't here", () => {
    expect(addressOf(placeAt("/r/T-12")!, undefined)).toBe("/r/T-12");
    expect(addressOf(placeAt("/r/X-12")!, "T")).toBe("/r/X-12");
    expect(addressOf(placeAt("/r/what%20is")!, "T")).toBe("/r/what%20is");
  });
  it("knows a record of another workspace", () => {
    expect(notHere({ record: 12, key: "X-12" }, "T")).toBe(true);
    expect(notHere({ record: 0, key: "what" }, "T")).toBe(true);
    // A key from before the workspace took its prefix is still its own.
    expect(notHere({ record: 12, key: "x-12" }, "T", ["X"])).toBe(false);
    expect(notHere({ record: 12, key: "t-12" }, "T")).toBe(false);
    expect(notHere({ record: 12 }, "T")).toBe(false);
  });
  it("says so when an address names nothing", () => {
    for (const path of ["/nope", "/r", "/r/T-1/more", "/projects"]) expect(placeAt(path)).toBeNull();
    expect(placeAt("/skills/%E0%A4%A")).not.toBeNull();
  });
});

describe("opening over", () => {
  it("goes back to what's open already instead of piling up", () => {
    const record: Place = { view: "open", over: [{ record: 3 }] };
    const skill = opened(record, { skill: "s" });
    expect(skill.over).toEqual([{ record: 3 }, { skill: "s" }]);
    expect(opened(skill, { record: 3 }).over).toEqual([{ record: 3 }]);
  });
});
