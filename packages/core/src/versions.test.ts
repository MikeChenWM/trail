import { describe, expect, it } from "vitest";
import { type AppUpdate, newerRelease, previewLooked, previewOf, updateDue } from "./index";

describe("which version is newer", () => {
  it("compares releases by their numbers", () => {
    expect(newerRelease("0.2.0", "0.1.9")).toBe(true);
    expect(newerRelease("0.1.9", "0.2.0")).toBe(false);
    expect(newerRelease("0.1.0", "0.1.0")).toBe(false);
  });

  it("puts a preview before its release and after the previews before it", () => {
    expect(newerRelease("0.1.0", "0.1.0-preview.3")).toBe(true);
    expect(newerRelease("0.1.0-preview.2", "0.1.0-preview.1")).toBe(true);
    expect(newerRelease("0.1.0-preview.1", "0.1.0-preview.2")).toBe(false);
    expect(newerRelease("0.1.0-preview.1", "0.1.0")).toBe(false);
  });

  it("doesn't take a build of the server for a release", () => {
    // What the cloud hands out between releases: the package's version and a hash.
    expect(newerRelease("0.1.0+3fa9c01b2e", "0.1.0-preview.1")).toBe(false);
    expect(newerRelease("0.1.0+3fa9c01b2e", "0.1.0")).toBe(false);
  });

  it("knows a preview by its name", () => {
    expect(previewOf("0.1.0-preview.4")).toBe(4);
    expect(previewOf("0.1.0")).toBeNull();
    expect(previewOf("0.1.0-rc.1")).toBeNull();
  });
});

describe("a preview looking for a newer one", () => {
  const at = "https://example.com/download/mac";
  const running: AppUpdate = { state: "idle", version: "0.1.0-preview.6" };
  it("says a newer one is out, or that it's up to date", () => {
    expect(previewLooked(running, "0.1.0-preview.7", at)).toEqual({ state: "available", version: "0.1.0-preview.6", next: "0.1.0-preview.7", download: at });
    expect(previewLooked(running, "0.1.0-preview.6", at)).toEqual({ state: "latest", version: "0.1.0-preview.6" });
    expect(previewLooked(running, "0.1.0-preview.5", at)).toEqual({ state: "latest", version: "0.1.0-preview.6" });
  });
  it("keeps what it knew when it can't look: ready to look again, or the newer one still there to download", () => {
    expect(previewLooked(running, null, at)).toEqual(running);
    const known = previewLooked(running, "0.1.0-preview.7", at);
    expect(previewLooked(known, null, at)).toEqual(known);
  });
  it("looks every few hours by the clock, sleep included, and again within the hour on waking or coming to the front", () => {
    const h = 3_600_000;
    expect(updateDue(null, 0, false)).toBe(true);
    expect(updateDue(0, 3 * h, false)).toBe(false);
    expect(updateDue(0, 4 * h, false)).toBe(true);
    expect(updateDue(0, 0.5 * h, true)).toBe(false);
    expect(updateDue(0, h, true)).toBe(true);
  });
});
