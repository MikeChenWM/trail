import { describe, expect, it } from "vitest";
import { RELATE_AS, conclusionOf, outlineOf, pickPart, relationLabel, relationOf } from "./index";

describe("a result's conclusion line", () => {
  it.each([
    ["# Pricing\n\n**Conclusion:** per seat, 15 to 40 USD.\n\n## Who\n\nLinear.", "per seat, 15 to 40 USD."],
    ["## Conclusion\n\nFree for one person.\n\n## Why\n\nStorage.", "Free for one person."],
    ["# Licenses\n\n2026-11-26. Read T-79 first.\n\n## Conclusion: FSL for the server\n\nBecause.", "FSL for the server"],
    ["# Title\n\nThe first paragraph says it.\n\nMore.", "The first paragraph says it."],
    ["```\ncode\n```\n\n- [Linear](https://linear.app) charges per seat", "Linear charges per seat"],
    ["## Only a heading", "Only a heading"],
    ["## Summary of the pricing research\n\nPer seat.", "Per seat."],
    ["Summary table below.\n\n| a |", "Summary table below."],
    ["# T\n\n**Conclusion**\n\nPer person.", "Per person."],
    ["## Conclusion\n\n```\ncode\n```\n\n## Next\n\nLater.", "Later."],
    ["Conclusion - per person, not per agent.", "per person, not per agent."],
    ["# T\n\n\u7ed3\u8bba\uff1a\u6309\u4eba\u6536\u8d39", "\u6309\u4eba\u6536\u8d39"],
    ["# T\n\n\u7ed3\u679c\u663e\u793a\u4e00\u5207\u6b63\u5e38", "\u7ed3\u679c\u663e\u793a\u4e00\u5207\u6b63\u5e38"],
  ])("%j reads %j", (body, line) => expect(conclusionOf(body)).toBe(line));

  // What agents read is whole, never cut into a half sentence (design.md, Product principles 7).
  it("is one line, whole however long", () => {
    const said = `${"word ".repeat(100)}and the end of it.`;
    const line = conclusionOf(`Summary: ${said}`);
    expect(line).toBe(said);
    expect(line).not.toContain("…");
  });
});

describe("a long result in parts", () => {
  const md = "# Report\n\nConclusion first.\n\n## One\n\naaa\n\n## Two\n\nbbb\n\n### Two, deeper\n\nccc\n\n```\n## not a heading\n```\n\n## Three\n\nddd\n";
  const parts = outlineOf(md);

  it("numbers headings, with the title in what comes first", () => {
    expect(parts.map((p) => [p.n, p.level, p.heading])).toEqual([
      [0, 0, ""],
      [1, 2, "One"],
      [2, 2, "Two"],
      [3, 3, "Two, deeper"],
      [4, 2, "Three"],
    ]);
    expect(md.slice(parts[0]!.start, parts[0]!.end)).toContain("Conclusion first.");
  });

  it("holds a part's subsections, and every character is in a top part", () => {
    expect(md.slice(parts[2]!.start, parts[2]!.end)).toContain("ccc");
    expect(md.slice(parts[2]!.start, parts[2]!.end)).not.toContain("ddd");
    expect(md.slice(parts[4]!.start, parts[4]!.end)).toBe("## Three\n\nddd\n");
    expect(parts.filter((p) => p.level <= 2).reduce((n, p) => n + p.chars, 0)).toBe(md.length);
  });

  it("is picked by number or heading", () => {
    expect(pickPart(parts, "2")).toMatchObject({ heading: "Two" });
    expect(pickPart(parts, "three")).toMatchObject({ n: 4 });
    expect(pickPart(parts, "deeper")).toMatchObject({ n: 3 });
    expect(pickPart(parts, "two")).toMatchObject({ n: 2 });
    expect(pickPart(parts, "t")).toMatch(/Give the number/);
    expect(pickPart(parts, "9")).toMatch(/0 to 4/);
  });

  it("knows code blocks by their fences, and C# from a closing #", () => {
    const md = "## Using C#\n\nx\n\n````\n```\n## fake\n```\n````\n\n~~~\n```\n~~~\n\n## Real\n\ny\n";
    expect(outlineOf(md).map((p) => p.heading)).toEqual(["Using C#", "Real"]);
    expect(pickPart(outlineOf(md), "7")).toMatch(/1 to 2/);
  });

  it("without headings is one part", () => {
    expect(outlineOf("just text")).toEqual([{ n: 0, level: 0, heading: "", chars: 9, start: 0, end: 9 }]);
  });
});

describe("how records belong together", () => {
  it("reads both ways", () => {
    expect(relationLabel("builds-on", true)).toBe("builds on");
    expect(relationLabel("builds-on", false)).toBe("built on by");
  });
  it.each([
    ["builds-on", "builds-on"],
    ["Follow up", "follow-up-of"],
    ["duplicate-of", "duplicate-of"],
    ["replaces", null],
    ["blocks", null],
  ])("%s is %s", (typed, r) => expect(relationOf(typed)).toBe(r));
  it("relates two ways; a duplicate is said only by dropping it", () => {
    expect([...RELATE_AS]).toEqual(["builds-on", "follow-up-of"]);
    expect(relationOf("duplicate")).toBeNull();
  });
});
