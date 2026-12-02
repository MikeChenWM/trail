import { describe, expect, it } from "vitest";
import { newsOf, serverHasNewer, updateLine } from "./update.ts";

const download = "https://example.com/download/mac";
const own = { fromApp: false, fromPreview: false, preview: null, download };

describe("newsOf", () => {
  it("a trail of its own is told to upgrade when the server hands out another", () => {
    expect(newsOf({ ...own, version: "0.1.0+aaa", serverCli: "0.1.0+bbb" })).toEqual({
      of: "cli",
      running: "0.1.0+aaa",
      latest: "0.1.0+bbb",
      run: "trail upgrade",
    });
    expect(newsOf({ ...own, version: "0.1.0+aaa", serverCli: "0.1.0+aaa" })).toBeNull();
    expect(newsOf({ ...own, version: "0.1.0+aaa", serverCli: null })).toBeNull();
  });

  it("a trail newer than the one the server hands out is told nothing", () => {
    expect(newsOf({ ...own, version: "0.2.0+aaa", serverCli: "0.1.9+bbb" })).toBeNull();
    expect(newsOf({ ...own, version: "0.1.0", serverCli: "0.1.0-preview.7" })).toBeNull();
    expect(newsOf({ ...own, version: "0.1.9", serverCli: "0.2.0" })).toEqual(expect.objectContaining({ of: "cli", latest: "0.2.0" }));
  });

  it("a trail run from the checkout says nothing", () => expect(newsOf({ ...own, version: "dev", serverCli: "0.1.0+bbb" })).toBeNull());

  it("a preview's trail is told of a newer preview, never trail upgrade, whatever CLI the server hands out", () => {
    const preview = { fromApp: true, fromPreview: true, version: "0.1.0-preview.4", serverCli: "0.1.0+bbb", download };
    expect(newsOf({ ...preview, preview: "0.1.0-preview.5" })).toEqual({ of: "app", running: "0.1.0-preview.4", latest: "0.1.0-preview.5", download });
    expect(newsOf({ ...preview, preview: "0.1.0-preview.4" })).toBeNull();
    expect(newsOf({ ...preview, preview: null })).toBeNull();
  });

  it("a signed app's trail is told only of a newer release, which the app installs", () => {
    const signed = { fromApp: true, fromPreview: false, preview: null, download, version: "0.1.0" };
    expect(newsOf({ ...signed, serverCli: "0.1.1" })).toEqual({ of: "app", running: "0.1.0", latest: "0.1.1", restart: true });
    expect(newsOf({ ...signed, serverCli: "0.1.0+bbb" })).toBeNull();
  });
});

describe("updateLine", () => {
  it("names trail upgrade only where it works", () => {
    expect(updateLine({ of: "cli", running: "a", latest: "b", run: "trail upgrade" }, true)).toMatch(/Run: trail upgrade$/);
    for (const agent of [true, false]) {
      expect(updateLine({ of: "app", running: "0.1.0-preview.4", latest: "0.1.0-preview.5", download }, agent)).not.toMatch(/upgrade/);
      expect(updateLine({ of: "app", running: "0.1.0-preview.4", latest: "0.1.0-preview.5", download }, agent)).toContain(download);
      expect(updateLine({ of: "app", running: "0.1.0", latest: "0.1.1", restart: true }, agent)).toMatch(/restart/);
    }
  });

  it("asks an agent to tell its person what only they can do", () => {
    expect(updateLine({ of: "app", running: "0.1.0-preview.4", latest: "0.1.0-preview.5", download }, true)).toMatch(/tell your person/);
    expect(updateLine({ of: "app", running: "0.1.0", latest: "0.1.1", restart: true }, true)).toMatch(/tell your person/);
  });
});

describe("serverHasNewer", () => {
  it("is a newer release, or another build of this one", () => {
    expect(serverHasNewer("0.1.0+aaa", "0.1.0+bbb", false)).toBe(true);
    expect(serverHasNewer("0.1.0+aaa", "0.2.0+bbb", false)).toBe(true);
    expect(serverHasNewer("0.1.0+aaa", "0.1.0+aaa", false)).toBe(false);
  });
  it("is never an older release, nothing at all, or anything for a trail run from source", () => {
    expect(serverHasNewer("0.2.0+aaa", "0.1.0+bbb", false)).toBe(false);
    expect(serverHasNewer("0.1.0", "0.1.0-preview.7", false)).toBe(false);
    expect(serverHasNewer("0.1.0+aaa", null, false)).toBe(false);
    expect(serverHasNewer("dev", "0.1.0+bbb", false)).toBe(false);
  });
  it("is only a newer release for the trail the app brought", () => {
    expect(serverHasNewer("0.1.0+aaa", "0.1.0+bbb", true)).toBe(false);
    expect(serverHasNewer("0.1.0-preview.6", "0.1.0", true)).toBe(true);
  });
});
