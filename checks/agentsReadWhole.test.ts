// What agents read is whole; what people see keeps its layout (docs/design.md, Product principles 7). An agent
// relays what Trail tells it, so a title, a summary, an ask or a description reaches it in full: `trail status`
// once cut titles at about 70 characters, and the agent could pass on only a key and half a title. People's views
// try not to cut either, but their layout matters more: a list row or an approval's title is one line, ending in
// "…" when long, and the whole is where it opens. The maintainer, 2026-11-29: "agents need to know the title;
// what people see tries not to cut, but the layout matters a lot".
import { conclusionOf, recordName } from "../packages/core/src/index.ts";
import { describe, expect, it } from "vitest";
import { lineAt, name, read, sources, withoutComments } from "./files.ts";

const LONG_TITLE =
  "When an agent names a record, the person sees what the work is about, not only its key, so nobody has to open Trail to know what the number means";

describe("what agents read is whole", () => {
  // The code agents read through: the CLI, what the server answers, and core, which both use.
  const agentCode = ["apps/cli/src", "apps/server/src", "packages/core/src"].flatMap(sources);

  it("no code an agent reads through cuts text and ends it in an ellipsis", () => {
    const cuts = agentCode.flatMap((f) => {
      const src = withoutComments(read(f));
      // A slice or substring from the start, then "…" within the same expression.
      return [...src.matchAll(/\.(?:slice|substring)\(\s*0\s*,[^;\n]{0,80}?…/g)].map((m) => `${name(f)}:${lineAt(src, m.index)}`);
    });
    expect(cuts).toEqual([]);
  });

  it("a record is named with its whole title", () => {
    expect(recordName({ key: "T-12", title: LONG_TITLE })).toBe(`T-12 "${LONG_TITLE}"`);
  });

  it("a result's conclusion is whole", () => {
    const said = `${"The conclusion runs on for a while, ".repeat(10)}and ends here.`;
    expect(conclusionOf(`## Conclusion\n\n${said}\n\nMore.`)).toBe(said);
  });
});

describe("what people see keeps its layout", () => {
  const css = read("packages/views/src/styles.css");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim(), body: m[2]! }));
  const rule = (selector: string) => rules.find((r) => r.selector === selector)?.body ?? "";

  it("a list row is one line high, its title ending in an ellipsis when long", () => {
    expect(rule(".row")).toMatch(/(?:^|[\s;])height:\s*38px/);
    expect(rule(".row .t")).toMatch(/white-space:\s*nowrap/);
    expect(rule(".row .t")).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("an approval's title is one line and its ask at most two", () => {
    expect(rule(".approval-name")).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(".approval-ask")).toMatch(/line-clamp:\s*2/);
  });

  it("a group's head is one line", () => {
    expect(rule(".gh")).toMatch(/(?:^|[\s;])height:\s*34px/);
    expect(rule(".gh .gh-title, .gh .gh-sub")).toMatch(/text-overflow:\s*ellipsis/);
  });
});
