import { describe, expect, it } from "vitest";
import { BRIEF_DAYS, briefDue } from "./index";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

describe("when a project's brief is due, by its age alone", () => {
  it("asks for a first one once the project's first record is BRIEF_DAYS old", () => {
    expect(briefDue({ briefAt: null, firstAt: null, lastAt: null }, NOW)).toBeNull();
    expect(briefDue({ briefAt: null, firstAt: daysAgo(BRIEF_DAYS - 1), lastAt: daysAgo(0) }, NOW)).toBeNull();
    expect(briefDue({ briefAt: null, firstAt: daysAgo(BRIEF_DAYS), lastAt: daysAgo(BRIEF_DAYS) }, NOW)).toBe("write");
    // The workspace's default project holds whatever came in: not asked for a first.
    expect(briefDue({ briefAt: null, firstAt: daysAgo(30), lastAt: daysAgo(0), catchAll: true }, NOW)).toBeNull();
  });
  it("asks for an update once it's BRIEF_DAYS old and anything happened in the project since", () => {
    expect(briefDue({ briefAt: daysAgo(BRIEF_DAYS - 1), firstAt: daysAgo(60), lastAt: daysAgo(0) }, NOW)).toBeNull();
    expect(briefDue({ briefAt: daysAgo(BRIEF_DAYS), firstAt: daysAgo(60), lastAt: daysAgo(0) }, NOW)).toBe("update");
    // A brief written anyway in the default project is kept up to date too.
    expect(briefDue({ briefAt: daysAgo(BRIEF_DAYS), firstAt: daysAgo(60), lastAt: daysAgo(1), catchAll: true }, NOW)).toBe("update");
  });
  it("leaves an old brief alone when nothing happened since it was written", () => {
    expect(briefDue({ briefAt: daysAgo(40), firstAt: daysAgo(60), lastAt: daysAgo(41) }, NOW)).toBeNull();
  });
  it("never counts records: a project full of them with a fresh brief isn't asked", () => {
    expect(briefDue({ briefAt: daysAgo(1), firstAt: daysAgo(400), lastAt: daysAgo(0) }, NOW)).toBeNull();
  });
});
