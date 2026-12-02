import type { Project } from "@trail/core";
import { describe, expect, it } from "vitest";
import { startLines } from "./records.ts";

const project = (name: string, stages: [string, string][]) =>
  ({ slug: name.toLowerCase(), name, stages: stages.map(([name, type]) => ({ name, type })) }) as unknown as Project;

describe("what an agent is told as it starts a record of its own", () => {
  const lines = startLines(
    "T-7",
    project("Site", [
      ["Todo", "todo"],
      ["Ready to merge", "waiting"],
      ["Releasing", "active"],
      ["Accepted online", "waiting"],
    ]),
  );

  it("starts, and asks first only what's worth a question", () => {
    expect(lines[0]).toContain("Start: your person judges the result");
    expect(lines[0]).toContain("Ask first only before what can't be undone, goes out to others, costs money or affects other people");
    expect(lines[0]).toContain('trail comment T-7 --said "<their words>" --asked');
  });

  // Telling the person what was asked, what done looks like and where it stops, and waiting for a nod, was
  // a confirmation asked every time: the person confirms the result.
  it("doesn't have it report to its person or wait for them before starting", () => {
    const all = lines.join("\n");
    expect(all).not.toMatch(/tell your person|wait for/i);
  });

  it("has it check the work against what done looks like itself, before the project's approvals", () => {
    expect(lines[1]).toContain('"Ready to merge" and "Accepted online" in Site');
    expect(lines[1]).toContain('check the work yourself against each "Done when"');
    expect(lines[1]).toContain("what shows it");
  });

  it("says so plainly when it doesn't know the project's stages", () => {
    expect(startLines("T-7", undefined)[1]).toContain("its project's approval");
  });
});
