import { describe, expect, it } from "vitest";
import { askOf, splitLinks } from "./text";

describe("what a note asks", () => {
  it.each([
    ["Found: it works.\nNot checked: Safari.\nYour call: ship it today?", "ship it today?"],
    ["**Found**: a\n\n**Your call:** ship, or wait a week?", "ship, or wait a week?"],
    ["Found: a. YOUR CALL：keep it?", "keep it?"],
    ["查到：首页慢在图片。\n没核对：手机上。\n要你定：今天上线吗？", "今天上线吗？"],
    ["查到：两种都行。需要你定： 用蓝的还是绿的", "用蓝的还是绿的"],
    ["没核对手机，要你定：今天上线吗", "今天上线吗"],
    ["Your call: A or B?\nFound: A is cheaper.", "A or B?"],
    ["Ready to look at.", "Ready to look at."],
    ["Two lines\n  as one", "Two lines as one"],
    ["Found: x\nYour call:", "Found: x Your call:"],
    ["", ""],
  ])("%j", (note, ask) => expect(askOf(note)).toBe(ask));
  it("takes no note", () => expect(askOf(null)).toBe(""));
});

describe("addresses in plain text", () => {
  const urls = (t: string) =>
    splitLinks(t)
      .filter((p) => p.url)
      .map((p) => p.text);
  it.each([
    ["See https://a.com/x.", ["https://a.com/x"]],
    ["(https://a.com/x_(y)) and http://b.com:80/?q=1&r=2, ok", ["https://a.com/x_(y)", "http://b.com:80/?q=1&r=2"]],
    ["看https://a.com/x这里，还有 https://b.com。", ["https://a.com/x", "https://b.com"]],
    ["<https://a.com/x> **https://b.com**", ["https://a.com/x", "https://b.com"]],
    ["javascript:alert(1) file:///etc https://", []],
  ])("%j", (text, want) => expect(urls(text)).toEqual(want));
  it("loses nothing", () => {
    for (const t of ["a https://a.com/x. b", "https://a.com", "none", ""])
      expect(
        splitLinks(t)
          .map((p) => p.text)
          .join(""),
      ).toBe(t);
  });
});
