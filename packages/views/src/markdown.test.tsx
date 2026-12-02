import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";
import { linkIcon } from "./ui";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("Markdown", () => {
  it("shows what reports are made of", () => {
    const out = html(
      "# Costs\n\nSpent **$69,590**.\n\n- [x] August\n- October\n\n| Vendor | USD |\n| --- | ---: |\n| GCP | 12 |\n\n> note\n\n```\na < b\n```\n\n~~old~~",
    );
    for (const part of [
      "<h2>Costs</h2>",
      "<strong>$69,590</strong>",
      'type="checkbox"',
      '<th class="right">USD</th>',
      "<td>GCP</td>",
      "<blockquote>",
      "a &lt; b",
      "<del>old</del>",
    ])
      expect(out).toContain(part);
  });
  it("never turns the text into HTML, or loads anything", () => {
    const out = html('<script>alert(1)</script>\n\n<img src="https://t.co/p.gif" onerror="x">\n\n![chart](https://t.co/p.png)\n\ninline <b onclick="x">b</b>');
    expect(out).not.toMatch(/<(script|img|b)\b/);
    expect(out).toContain('<a href="https://t.co/p.png"');
  });
  it("links only web addresses", () => {
    expect(html("[a](https://a.co/x) https://b.co")).toMatch(/href="https:\/\/a\.co\/x" target="_blank" rel="noreferrer".*href="https:\/\/b\.co"/);
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScript:alert(1)",
      "&#106;avascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "./local.md",
      "//a.co",
    ])
      expect(html(`[a](${bad}) ![b](${bad}) [c][r]\n\n[r]: ${bad}`)).not.toContain("<a ");
  });
  it("survives an unfinished text", () => {
    for (const cut of ["```\ncode", "| a | b |\n| --- |", "**bold", "[link](", "[^1]", "- "]) expect(() => html(cut)).not.toThrow();
  });
});

describe("linkIcon", () => {
  it.each([
    ["https://github.com/a/b/pull/7", "pr"],
    ["https://acme.feishu.cn/docx/abc", "doc"],
    ["https://claude.ai/artifact/abc", "doc"],
    ["https://a.co/report.pdf?x=1", "doc"],
    ["https://notclaude.ai/x", "globe"],
    ["https://a.co/", "globe"],
  ])("%s is %s", (url, icon) => expect(linkIcon(url)).toBe(icon));
});
